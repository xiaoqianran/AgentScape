"""Synchronous client for the AgentScape owner MCP world protocol."""

from __future__ import annotations

import json
import os
import re
from contextlib import AbstractContextManager, closing
from copy import deepcopy
from dataclasses import dataclass
from time import monotonic, sleep
from typing import Any, Generator, Generic, Iterator, Literal, Mapping, NotRequired, Sequence, TypedDict, TypeVar, cast
from urllib.parse import urljoin, urlsplit, urlunsplit
from uuid import uuid4

import httpx

from .errors import AgentScapeClientError

_DEFAULT_URL = "http://127.0.0.1:39015/mcp"
_MCP_VERSION = "2026-07-28"
_MAX_BYTES = 10 * 1024 * 1024
_MAX_INTEGER = (1 << 53) - 1
_UUID = re.compile(
    r"(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"
    r"|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)", re.I,
)
_CODE = re.compile(r"[A-Z][A-Z0-9_]{0,79}")
T = TypeVar("T")


class RevisionCursor(TypedDict):
    worldSessionId: str
    revision: int


class RevisionPage(TypedDict):
    status: Literal["ok", "snapshot-required"]
    cursor: RevisionCursor
    revisions: list[int]
    hasMore: bool


class WorldSnapshot(TypedDict):
    worldSessionId: str
    revision: int
    total: int
    objects: list[dict[str, Any]]


class Pose(TypedDict):
    position: tuple[float, float, float] | list[float]
    quaternion: NotRequired[tuple[float, float, float, float] | list[float]]


class PreparedUpdate(TypedDict):
    operation: Literal["object.patchTransform", "object.setTransform"]
    params: dict[str, Any]
    options: dict[str, Any]


class PhysicsObservation(TypedDict):
    id: str
    source: Literal["solver", "transform-state"]
    revision: int
    tick: int
    position: list[float]
    quaternion: list[float]
    colliderCount: int
    bodyType: Literal["dynamic", "fixed", "kinematic"] | None
    motion: dict[str, Any] | None


class NavigationPreview(TypedDict):
    actor: str
    position: list[float]
    revision: int
    reachable: bool
    reason: NotRequired[str | None]
    path: list[list[float]]
    cost: float | None


class PoseEdit(TypedDict):
    id: str
    transform: Pose


@dataclass(frozen=True, slots=True)
class WorldOperationSpec:
    name: str
    mode: str
    input_schema: dict[str, Any]
    world_session_id: Literal["none", "optional", "required"]
    request_id: Literal["unsupported", "required"]
    supports_expected_revision: bool
    requires_expected_revision: bool = False
    supports_optional_request_id: bool = False


@dataclass(frozen=True, slots=True)
class WorldReceipt(Generic[T]):
    """Decoded v1 receipt. A successful control request is not physical verification."""

    operation: str
    ok: bool
    data: T
    world_session_id: str | None = None
    request_id: str | None = None
    revision: int | None = None
    mutation: str | None = None
    verification: Any = None
    error_code: str | None = None
    issues: tuple[dict[str, Any], ...] = ()
    version: Literal[1] = 1


class WorldOperationError(AgentScapeClientError):
    """Safe error code and optional validated receipt/correlation ID."""

    def __init__(self, code: str, *, request_id: str | None = None,
                 receipt: WorldReceipt[dict[str, Any] | None] | None = None,
                 http_status: int | None = None) -> None:
        self.code = code
        self.request_id = request_id
        self.receipt = receipt
        self.http_status = http_status
        super().__init__(code)


def _uint(value: Any, minimum: int = 0, maximum: int = _MAX_INTEGER) -> bool:
    return type(value) is int and minimum <= value <= maximum


def _uuid(value: Any) -> bool:
    return isinstance(value, str) and _UUID.fullmatch(value) is not None


def _endpoint(url: str) -> str:
    try:
        parsed = urlsplit(url)
        parsed.port
    except (TypeError, ValueError):
        raise WorldOperationError("INVALID_MCP_URL") from None
    if not isinstance(url, str) or re.search(r"[\x00-\x20\x7f\\?#]", url) or not parsed.hostname or (
        parsed.username is not None or parsed.password is not None
    ) or not (parsed.scheme == "https" or
              parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}):
        raise WorldOperationError("INVALID_MCP_URL")
    return urlunsplit((parsed.scheme, parsed.netloc, "/mcp" if parsed.path in ("", "/") else parsed.path, "", ""))


def _invalid_json_constant(_: str) -> None:
    raise ValueError("Non-JSON number")


def _json(body: bytes | str) -> Any:
    return json.loads(body, parse_constant=_invalid_json_constant)


def _catalog(data: Any) -> dict[str, WorldOperationSpec]:
    if not isinstance(data, dict) or not _uint(data.get("version"), 1, 1) or not isinstance(data.get("operations"), list):
        raise WorldOperationError("INVALID_OPERATION_CATALOG")
    catalog = {}
    for spec in data["operations"]:
        if not isinstance(spec, dict):
            raise WorldOperationError("INVALID_OPERATION_CATALOG")
        name, mode, schema = spec.get("name"), spec.get("mode"), spec.get("inputSchema")
        world, request = spec.get("worldSessionId"), spec.get("requestId")
        supports, requires = spec.get("supportsExpectedRevision"), spec.get("requiresExpectedRevision", False)
        optional = spec.get("supportsOptionalRequestId", False)
        if (not isinstance(name, str) or not 1 <= len(name) <= 64 or name in catalog or
                not isinstance(mode, str) or not mode or not isinstance(schema, dict) or
                world not in ("none", "optional", "required") or request not in ("unsupported", "required") or
                type(supports) is not bool or type(requires) is not bool or type(optional) is not bool or requires and not supports):
            raise WorldOperationError("INVALID_OPERATION_CATALOG")
        catalog[name] = WorldOperationSpec(name, mode, schema, world, request, supports, requires, optional)
    return catalog


def _validate_revision_args(world: str, after: RevisionCursor | None, limit: int) -> None:
    if not _uuid(world) or not _uint(limit, 1, 128) or after is not None and (
            not isinstance(after, dict) or set(after) != {"worldSessionId", "revision"} or
            not _uuid(after.get("worldSessionId")) or not _uint(after.get("revision"))):
        raise WorldOperationError("INVALID_ARGUMENTS")


def _revision_page(page: Any, world: str, after: RevisionCursor | None, limit: int) -> RevisionPage:
    if not isinstance(page, dict):
        raise WorldOperationError("INVALID_REVISION_PAGE")
    status, cursor, values, more = page.get("status"), page.get("cursor"), page.get("revisions"), page.get("hasMore")
    if (status not in ("ok", "snapshot-required") or not isinstance(cursor, dict) or
            cursor.get("worldSessionId") != world or not _uint(cursor.get("revision")) or
            not isinstance(values, list) or len(values) > limit or type(more) is not bool):
        raise WorldOperationError("INVALID_REVISION_PAGE")
    if status == "snapshot-required":
        if values or more:
            raise WorldOperationError("INVALID_REVISION_PAGE")
    elif (after is None or after["worldSessionId"] != world or
          any(not _uint(value, after["revision"] + index, after["revision"] + index)
              for index, value in enumerate(values, 1)) or
          cursor["revision"] != after["revision"] + len(values) or (more and not values)):
        raise WorldOperationError("INVALID_REVISION_PAGE")
    return cast(RevisionPage, page)


class WorldClient:
    """Authenticated headless world controls. One client does not own the server's worlds."""

    def __init__(self, *, url: str | None = None, token: str | None = None, timeout: float = 30.0,
                 client: httpx.Client | None = None) -> None:
        """Read the authenticated operation catalog. Timeout is in seconds."""
        endpoint = _endpoint(url if url is not None else os.environ.get("AGENTSCAPE_MCP_URL") or _DEFAULT_URL)
        credential = token if token is not None else os.environ.get("AGENTSCAPE_MCP_TOKEN")
        if not isinstance(credential, str) or not re.fullmatch(r"[!-~]{32,}", credential):
            raise WorldOperationError("TOKEN_REQUIRED")
        if type(timeout) not in (int, float) or not 0 < timeout <= 600:
            raise WorldOperationError("INVALID_TIMEOUT")
        self._endpoint = endpoint
        self._token = credential
        self._timeout = timeout
        self._owned = client is None
        self._client = httpx.Client(trust_env=False) if client is None else client
        self._closed = False
        try:
            _, data = self._tool("world_operation_list", {}, deadline=monotonic() + timeout)
            self._catalog = _catalog(data)
        except BaseException:
            self.close()
            raise

    def __enter__(self) -> WorldClient:
        self._require_open()
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._token = ""
        if self._owned:
            self._client.close()

    def _require_open(self) -> None:
        if self._closed:
            raise WorldOperationError("CLIENT_CLOSED")

    def operations(self) -> tuple[WorldOperationSpec, ...]:
        """The profile-filtered catalog returned at connection time."""
        self._require_open()
        return tuple(self._catalog.values())

    def _tool(self, name: str, arguments: dict[str, Any], *, deadline: float,
              request_id: str | None = None) -> tuple[bool, Any]:
        self._require_open()
        correlation_id = str(uuid4())
        envelope = {
            "jsonrpc": "2.0", "id": correlation_id, "method": "tools/call",
            "params": {"name": name, "arguments": arguments, "_meta": {
                "io.modelcontextprotocol/protocolVersion": _MCP_VERSION,
                "io.modelcontextprotocol/clientInfo": {"name": "agentscape-python", "version": "1"},
                "io.modelcontextprotocol/clientCapabilities": {},
            }},
        }
        try:
            body = json.dumps(envelope, separators=(",", ":"), allow_nan=False).encode()
        except (TypeError, ValueError, OverflowError, RecursionError):
            raise WorldOperationError("INVALID_ARGUMENTS", request_id=request_id) from None
        if len(body) > _MAX_BYTES:
            raise WorldOperationError("REQUEST_LIMIT", request_id=request_id)
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "application/json, text/event-stream",
                   "Content-Type": "application/json", "Accept-Encoding": "identity", "MCP-Protocol-Version": _MCP_VERSION,
                   "Mcp-Method": "tools/call", "Mcp-Name": name}
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise WorldOperationError("TIMEOUT", request_id=request_id)
        try:
            with self._client.stream("POST", self._endpoint, content=body, headers=headers,
                                     timeout=remaining, follow_redirects=False) as response:
                if not response.is_success:
                    code = ("AUTHENTICATION_FAILED" if response.status_code in (401, 403) else
                            "RATE_LIMITED" if response.status_code == 429 else "MCP_TRANSPORT_ERROR")
                    raise WorldOperationError(code, http_status=response.status_code, request_id=request_id)
                if response.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
                    raise WorldOperationError("INVALID_MCP_RESPONSE", request_id=request_id)
                if response.headers.get("content-encoding", "identity").lower() != "identity":
                    raise WorldOperationError("INVALID_MCP_RESPONSE", request_id=request_id)
                content = bytearray()
                for chunk in response.iter_bytes(chunk_size=65536):
                    if monotonic() >= deadline:
                        raise WorldOperationError("TIMEOUT", request_id=request_id)
                    if len(content) + len(chunk) > _MAX_BYTES:
                        raise WorldOperationError("RESPONSE_LIMIT", request_id=request_id)
                    content.extend(chunk)
        except httpx.TimeoutException:
            raise WorldOperationError("TIMEOUT", request_id=request_id) from None
        except (httpx.RequestError, httpx.InvalidURL):
            raise WorldOperationError("MCP_TRANSPORT_ERROR", request_id=request_id) from None
        try:
            payload = _json(bytes(content))
            if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0" or payload.get("id") != correlation_id:
                raise ValueError
            if "error" in payload:
                raise WorldOperationError("MCP_RPC_ERROR", request_id=request_id)
            result = payload["result"]
            if not isinstance(result, dict) or result.get("resultType", "complete") != "complete":
                raise ValueError
            is_error = result.get("isError", False)
            if type(is_error) is not bool:
                raise ValueError
            data = result.get("structuredContent")
            if data is None:
                chunks = result.get("content")
                if not isinstance(chunks, list):
                    raise ValueError
                text = next((item.get("text") for item in chunks if isinstance(item, dict) and item.get("type") == "text"), None)
                try:
                    data = _json(text) if isinstance(text, str) else None
                except (ValueError, RecursionError):
                    # MCP may use plain text for errors (for example, an unavailable tool).
                    if not is_error:
                        raise
                if text is None and not is_error:
                    raise ValueError
            # Never surface a server's credential echo in a typed receipt or error.
            serialized_token = json.dumps(self._token, ensure_ascii=False)[1:-1]
            if serialized_token in json.dumps(data, ensure_ascii=False):
                raise WorldOperationError("INVALID_MCP_RESPONSE", request_id=request_id)
            if name == "world_operation_list" and is_error:
                raise WorldOperationError("OPERATION_UNAVAILABLE")
            return is_error, data
        except (KeyError, ValueError, RecursionError):
            raise WorldOperationError("INVALID_MCP_RESPONSE", request_id=request_id) from None

    def execute(self, operation: str, params: Mapping[str, Any] | None = None, *,
                world: str | None = None, request_id: str | None = None,
                expected_revision: int | None = None) -> WorldReceipt[dict[str, Any]]:
        """Execute a discovered v1 operation. Writes are never retried automatically."""
        return self._execute(operation, params, world=world, request_id=request_id,
                             expected_revision=expected_revision, deadline=monotonic() + self._timeout)

    def _execute(self, operation: str, params: Mapping[str, Any] | None, *, deadline: float,
                 world: str | None = None, request_id: str | None = None,
                 expected_revision: int | None = None) -> WorldReceipt[dict[str, Any]]:
        self._require_open()
        spec = self._catalog.get(operation) if isinstance(operation, str) else None
        if spec is None:
            raise WorldOperationError("OPERATION_UNAVAILABLE")
        if (params is not None and not isinstance(params, Mapping) or world is not None and not _uuid(world) or
                request_id is not None and not _uuid(request_id) or
                expected_revision is not None and not _uint(expected_revision)):
            raise WorldOperationError("INVALID_ARGUMENTS")
        if world is None and spec.world_session_id == "required":
            raise WorldOperationError("WORLD_SESSION_REQUIRED")
        if world is not None and spec.world_session_id == "none":
            raise WorldOperationError("WORLD_SESSION_UNSUPPORTED")
        if request_id is not None and spec.request_id == "unsupported" and not spec.supports_optional_request_id:
            raise WorldOperationError("REQUEST_ID_UNSUPPORTED")
        if expected_revision is not None and not spec.supports_expected_revision:
            raise WorldOperationError("EXPECTED_REVISION_UNSUPPORTED")
        if expected_revision is None and spec.requires_expected_revision:
            raise WorldOperationError("REVISION_REQUIRED")
        if request_id is None and (spec.request_id == "required" or spec.supports_optional_request_id):
            request_id = str(uuid4())
        if request_id == self._token:
            raise WorldOperationError("INVALID_ARGUMENTS")
        request: dict[str, Any] = {"version": 1, "operation": operation, "params": {} if params is None else dict(params)}
        for key, value in (("worldSessionId", world), ("requestId", request_id), ("expectedRevision", expected_revision)):
            if value is not None:
                request[key] = value
        is_error, raw = self._tool("world_operation_execute", request, request_id=request_id, deadline=deadline)
        if is_error and (not isinstance(raw, dict) or "version" not in raw):
            raise WorldOperationError("MCP_TOOL_FAILED", request_id=request_id)
        if (not isinstance(raw, dict) or not _uint(raw.get("version"), 1, 1) or raw.get("operation") != operation or
                any((key in raw) != (key in request) or raw.get(key) != request.get(key)
                    for key in ("requestId", "worldSessionId")) or
                type(raw.get("ok")) is not bool or raw["ok"] == is_error or
                ("revision" in raw and not _uint(raw["revision"])) or
                ("mutation" in raw and not isinstance(raw["mutation"], str))):
            raise WorldOperationError("INVALID_OPERATION_RESULT", request_id=request_id)
        data = raw.get("data")
        if (raw["ok"] or "data" in raw) and not isinstance(data, dict):
            raise WorldOperationError("INVALID_OPERATION_RESULT", request_id=request_id)
        error = raw.get("error")
        code = error.get("code") if isinstance(error, dict) else None
        if (raw["ok"] and "error" in raw or not raw["ok"] and
                (not isinstance(code, str) or not _CODE.fullmatch(code))):
            raise WorldOperationError("INVALID_OPERATION_RESULT", request_id=request_id)
        receipt = WorldReceipt(operation=operation, ok=raw["ok"], data=data, world_session_id=world,
                               request_id=request_id, revision=raw.get("revision"), mutation=raw.get("mutation"),
                               verification=raw.get("verification"), error_code=code,
                               issues=tuple(error["issues"]) if code == "INVALID_ARGUMENTS" and isinstance(error.get("issues"),list) else ())
        if not receipt.ok:
            raise WorldOperationError(cast(str, code), request_id=request_id, receipt=receipt)
        return cast(WorldReceipt[dict[str, Any]], receipt)

    def snapshot(self, world: str, *, page_size: int = 100, attempts: int = 3,
                 max_objects: int = 100000) -> WorldSnapshot:
        """Read a headless object projection at one managed revision."""
        if not (_uint(page_size, 1, 1000) and _uint(attempts, 1, 3) and _uint(max_objects, 1, 100000)):
            raise WorldOperationError("INVALID_ARGUMENTS")
        deadline = monotonic() + self._timeout
        status = self._execute("world.status", {}, world=world, deadline=deadline)
        if status.data.get("worldSessionId") != world:
            raise WorldOperationError("INVALID_OPERATION_RESULT")
        for _ in range(attempts):
            objects: list[dict[str, Any]] = []
            ids: set[str] = set()
            offset, revision, total = 0, None, None
            for _ in range(1000):
                result = self._execute("query.objects", {"offset": offset, "limit": page_size},
                                       world=world, deadline=deadline)
                page = result.data
                if "projectBinding" in page:
                    raise WorldOperationError("SNAPSHOT_SCOPE_UNSUPPORTED")
                page_revision, page_total, items = page.get("revision"), page.get("total"), page.get("objects")
                if (page.get("schema") != "agentscape.scene-object-page" or not _uint(page.get("schemaVersion"), 1, 1) or
                        not _uint(page_revision) or page_revision != result.revision or not _uint(page_total) or
                        not _uint(page.get("offset"), offset, offset) or not isinstance(items, list)):
                    raise WorldOperationError("INVALID_OBJECT_PAGE")
                if revision is not None and (revision != page_revision or total != page_total):
                    break
                revision, total = page_revision, page_total
                if total > max_objects:
                    raise WorldOperationError("SNAPSHOT_LIMIT")
                count = min(page_size, total - offset)
                next_offset = offset + count if offset + count < total else None
                next_actual = page.get("nextOffset")
                if (count < 0 or len(items) != count or "nextOffset" not in page or
                        (next_actual is not None if next_offset is None else not _uint(next_actual, next_offset, next_offset))):
                    raise WorldOperationError("INVALID_OBJECT_PAGE")
                for item in items:
                    object_id = item.get("id") if isinstance(item, dict) else None
                    if not isinstance(object_id, str) or not object_id or object_id in ids:
                        raise WorldOperationError("INVALID_OBJECT_PAGE")
                    ids.add(object_id)
                    objects.append(item)
                if next_offset is None:
                    return {"worldSessionId": world, "revision": revision, "total": total, "objects": objects}
                offset = next_offset
            else:
                raise WorldOperationError("SNAPSHOT_LIMIT")
        raise WorldOperationError("REVISION_CONFLICT")

    def revisions(self, world: str, *, after: RevisionCursor | None = None,
                  limit: int = 32) -> WorldReceipt[RevisionPage]:
        _validate_revision_args(world, after, limit)
        params = {"limit": limit}
        result = self.execute("world.revisions", params if after is None else {**params, "after": after}, world=world)
        _revision_page(result.data, world, after, limit)
        return cast(WorldReceipt[RevisionPage], result)

    def watch_revisions(self, world: str, *, after: RevisionCursor | None = None,
                        limit: int = 32) -> AbstractContextManager[Iterator[RevisionPage]]:
        """Yield server-pushed pages inside a context manager. Never reconnect implicitly."""
        self._require_open()
        _validate_revision_args(world, after, limit)
        if "world.revisions" not in self._catalog or not urlsplit(self._endpoint).path.endswith("/mcp"):
            raise WorldOperationError("OPERATION_UNAVAILABLE")
        return closing(self._watch_revisions(world, after, limit))

    def _watch_revisions(self, world: str, after: RevisionCursor | None,
                         limit: int) -> Generator[RevisionPage, None, None]:
        self._require_open()
        target = urljoin(self._endpoint, "world-events")
        request: dict[str, Any] = {"worldSessionId": world, "limit": limit}
        if after is not None:
            request["after"] = after
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "application/x-ndjson",
                   "Accept-Encoding": "identity"}
        # The server sends a blank heartbeat every 20 s, while the connect and
        # write timeouts still use the caller's configured bound.
        timeout = httpx.Timeout(self._timeout, read=max(self._timeout, 30.0))
        pending = b""
        try:
            with self._client.stream("POST", target, headers=headers, json=request,
                                     timeout=timeout, follow_redirects=False) as response:
                if not response.is_success:
                    code = {
                        400: "INVALID_ARGUMENTS", 401: "AUTHENTICATION_FAILED", 403: "AUTHENTICATION_FAILED",
                        404: "SESSION_OR_STREAM_NOT_FOUND", 409: "PROJECT_RUNTIME_QUARANTINED",
                        429: "REVISION_STREAM_OR_RATE_LIMIT",
                    }.get(response.status_code, "MCP_TRANSPORT_ERROR")
                    raise WorldOperationError(code, http_status=response.status_code)
                if (response.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/x-ndjson"
                        or response.headers.get("content-encoding", "identity").lower() != "identity"):
                    raise WorldOperationError("INVALID_REVISION_STREAM")
                for chunk in response.iter_bytes():
                    *lines, pending = (pending + chunk).split(b"\n")
                    if len(pending) > 8192:
                        raise WorldOperationError("INVALID_REVISION_STREAM")
                    for line in lines:
                        self._require_open()
                        if len(line) > 8192:
                            raise WorldOperationError("INVALID_REVISION_STREAM")
                        if not line.rstrip(b"\r"):
                            continue
                        try:
                            page = _json(line.decode("utf-8"))
                            credential = json.dumps(self._token, ensure_ascii=False)[1:-1]
                            if credential in json.dumps(page, ensure_ascii=False):
                                raise ValueError
                        except (ValueError, RecursionError):
                            raise WorldOperationError("INVALID_REVISION_STREAM") from None
                        if isinstance(page, dict) and page.get("error") in ("SESSION_CLOSED", "PROJECT_RUNTIME_QUARANTINED"):
                            raise WorldOperationError(page["error"])
                        parsed = _revision_page(page, world, after, limit)
                        after = parsed["cursor"].copy()
                        yield parsed
                if pending:
                    raise WorldOperationError("INVALID_REVISION_STREAM")
                raise WorldOperationError("REVISION_STREAM_DISCONNECTED")
        except httpx.TimeoutException:
            raise WorldOperationError("TIMEOUT") from None
        except httpx.RequestError:
            raise WorldOperationError("REVISION_STREAM_DISCONNECTED") from None

    def transform_transaction(self, world: str, transforms: Sequence[PoseEdit], *, expected_revision: int,
                              request_id: str | None = None) -> WorldReceipt[dict[str, Any]]:
        return self.execute("scene.transformTransaction", {"transforms": list(transforms)}, world=world,
                            expected_revision=expected_revision, request_id=request_id)

    def step(self, world: str, steps: int, *, expected_revision: int | None = None,
             request_id: str | None = None) -> WorldReceipt[dict[str, Any]]:
        return self.execute("simulation.step", {"steps": steps}, world=world,
                            expected_revision=expected_revision, request_id=request_id)


    def inspect_physics(self, world: str, id: str) -> WorldReceipt[PhysicsObservation]:
        return cast(WorldReceipt[PhysicsObservation], self.execute("physics.inspect", {"id": id}, world=world))

    def preview_navigation(self, world: str, actor: str, position: Sequence[float]) -> WorldReceipt[NavigationPreview]:
        return cast(WorldReceipt[NavigationPreview], self.execute("navigation.preview", {"actor": actor, "position": list(position)}, world=world))

    def diagnose_navigation(self, world: str, actor: str, position: Sequence[float]) -> WorldReceipt[dict[str, Any]]:
        return self.execute("navigation.diagnose", {"actor": actor, "position": list(position)}, world=world)

    def navigate(self, world: str, actor: str, position: Sequence[float], *, expected_revision: int,
                 request_id: str | None = None) -> WorldReceipt[dict[str, Any]]:
        return self.execute("navigation.move", {"actor": actor, "position": list(position)}, world=world,
                            expected_revision=expected_revision, request_id=request_id)

    def prepare_update(self, world: str, id: str, changes: Mapping[str, Any], *,
                       expected_revision: int | None = None, request_id: str | None = None,
                       allow_legacy_full_transform: bool = False) -> PreparedUpdate:
        # Exact transport-neutral envelope, compatible with the Node helper.
        if not id or not changes or set(changes) - {"position", "quaternion", "scale"}:
            raise WorldOperationError("INVALID_ARGUMENTS")
        if not allow_legacy_full_transform:
            if not any(spec.name == "object.patchTransform" for spec in self.operations()):
                raise WorldOperationError("PATCH_TRANSFORM_UNAVAILABLE")
            pose = self.inspect_physics(world, id)
            revision = pose.data["revision"]
            if expected_revision is not None and revision != expected_revision:
                raise WorldOperationError("REVISION_CONFLICT")
            return {"operation":"object.patchTransform", "params":{"id":id,"changes":deepcopy(dict(changes))},
                    "options":{"world":world,"expectedRevision":revision,"requestId":request_id or str(uuid4())}}
        snapshot = self.snapshot(world)
        if expected_revision is not None and snapshot["revision"] != expected_revision:
            raise WorldOperationError("REVISION_CONFLICT")
        for obj in snapshot["objects"]:
            if obj["id"] == id:
                transform = obj.get("transform")
                if not isinstance(transform, dict) or not {"position", "quaternion", "scale"} <= transform.keys():
                    raise WorldOperationError("TRANSFORM_NOT_AVAILABLE")
                return {"operation":"object.setTransform", "params":{"id":id,"transform":{**transform, **changes}},
                        "options":{"world":world,"expectedRevision":snapshot["revision"],"requestId":request_id or str(uuid4())}}
        raise WorldOperationError("OBJECT_NOT_FOUND")

    def update(self, world: str, id: str, changes: Mapping[str, Any], *,
               expected_revision: int | None = None, request_id: str | None = None,
               allow_legacy_full_transform: bool = False) -> WorldReceipt[dict[str, Any]]:
        plan = self.prepare_update(world,id,changes,expected_revision=expected_revision,request_id=request_id,
                                   allow_legacy_full_transform=allow_legacy_full_transform)
        return self.execute(plan["operation"],plan["params"],world=world,
                            expected_revision=plan["options"]["expectedRevision"],request_id=plan["options"]["requestId"])

    def wait_task(self, world: str, job_id: str, *, timeout: float = 30.0,
                  poll_interval: float = 0.1) -> WorldReceipt[dict[str, Any]]:
        # Local deadline. Neither timeout nor stopping the wait cancels remote work.
        if not 0 < timeout <= 600 or not 0.02 <= poll_interval <= 5:
            raise WorldOperationError("INVALID_ARGUMENTS")
        deadline = monotonic() + timeout
        while True:
            if monotonic() >= deadline:
                raise WorldOperationError("TIMEOUT")
            try:
                receipt = self._execute("task.status", {"jobId": job_id}, world=world, deadline=deadline)
                if receipt.data["status"] != "running":
                    return receipt
            except WorldOperationError as error:
                if error.code != "SESSION_BUSY":
                    raise
            sleep(max(0, min(poll_interval, deadline-monotonic())))
