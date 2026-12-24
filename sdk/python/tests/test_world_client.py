import json
from uuid import uuid4

import httpx
import pytest

from agentscape import WorldClient, WorldOperationError

TOKEN = "placeholder_AgentScape_token_above_32"
WORLD = str(uuid4())
OTHER = str(uuid4())
REQUEST = str(uuid4())


def spec(name, world="required", write=False, expected=False):
    return {"name": name, "mode": "edit" if write else "read", "inputSchema": {"type": "object"},
            "worldSessionId": world, "requestId": "required" if write else "unsupported",
            "supportsExpectedRevision": write, "requiresExpectedRevision": expected}


SPECS = [
    spec("world.list", "none"), spec("world.status"), spec("query.objects"), spec("world.revisions"),
    spec("scene.transformTransaction", write=True, expected=True),
]


def receipt(args, data=None, *, revision=None, error=None):
    return {"version": 1, "operation": args["operation"], "ok": error is None,
            **{key: args[key] for key in ("worldSessionId", "requestId") if key in args},
            **({"data": data} if data is not None else {}),
            **({"revision": revision} if revision is not None else {}),
            **({"error": {"code": error}} if error else {})}


def transport(execute, *, specs=SPECS):
    def receive(request):
        assert request.url == "http://127.0.0.1:39015/mcp"
        assert request.headers["authorization"] == "Bearer " + TOKEN
        rpc = json.loads(request.content)
        assert request.headers["Mcp-Method"] == rpc["method"] == "tools/call"
        assert request.headers["Mcp-Name"] == rpc["params"]["name"]
        assert request.headers["MCP-Protocol-Version"] == "2026-07-28"
        if rpc["params"]["name"] == "world_operation_list":
            result = {"version": 1, "operations": specs}
        else:
            assert rpc["params"]["name"] == "world_operation_execute"
            result = execute(rpc["params"]["arguments"])
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": rpc["id"], "result": {
            "resultType": "complete", "isError": result.get("ok") is False,
            "content": [{"type": "text", "text": json.dumps(result)}],
        }})
    return httpx.Client(transport=httpx.MockTransport(receive), follow_redirects=True)


def make_client(execute, **kw):
    return WorldClient(token=TOKEN, client=transport(execute, **kw))


def test_discovered_operations_validate_scope_revision_request_id_and_parameter_encoding():
    calls = []

    def execute(args):
        calls.append(args)
        return receipt(args, {"appliedCount": 2}, revision=8)

    with make_client(execute) as client:
        assert {op.name for op in client.operations()} == {op["name"] for op in SPECS}
        for operation, kwargs, code in [
            ("world.save", {"world": WORLD}, "OPERATION_UNAVAILABLE"),
            ("world.status", {}, "WORLD_SESSION_REQUIRED"),
            ("world.list", {"world": WORLD}, "WORLD_SESSION_UNSUPPORTED"),
            ("world.status", {"world": WORLD, "request_id": REQUEST}, "REQUEST_ID_UNSUPPORTED"),
            ("world.status", {"world": WORLD, "expected_revision": 7}, "EXPECTED_REVISION_UNSUPPORTED"),
            ("scene.transformTransaction", {"world": WORLD}, "REVISION_REQUIRED"),
            ("scene.transformTransaction", {"world": WORLD, "expected_revision": True}, "INVALID_ARGUMENTS"),
            ("scene.transformTransaction", {"world": "not-a-uuid", "expected_revision": 7}, "INVALID_ARGUMENTS"),
        ]:
            with pytest.raises(WorldOperationError, match=code):
                client.execute(operation, **kwargs)
        with pytest.raises(WorldOperationError, match="INVALID_ARGUMENTS"):
            client.execute("world.status", {"bad": float("nan")}, world=WORLD)
        assert not calls
        result = client.transform_transaction(WORLD, [], expected_revision=7)
        assert result.ok and result.version == 1 and result.world_session_id == WORLD
        assert result.revision == 8 and result.data["appliedCount"] == 2
        assert calls[0]["requestId"] == result.request_id
        assert calls[0]["expectedRevision"] == 7
        client.transform_transaction(WORLD, [], expected_revision=7, request_id=REQUEST)
        assert calls[-1]["requestId"] == REQUEST
    with pytest.raises(WorldOperationError, match="CLIENT_CLOSED"):
        client.execute("world.list")


@pytest.mark.parametrize("change", [
    {"operation": "scene.batch"}, {"requestId": OTHER}, {"worldSessionId": OTHER},
    {"revision": True}, {"version": False}, {"ok": "true"}, {"data": []},
])
def test_rejects_malformed_operation_receipts(change):
    with make_client(lambda args: {**receipt(args, {}, revision=3), **change}) as client:
        with pytest.raises(WorldOperationError, match="INVALID_OPERATION_RESULT"):
            client.execute("scene.transformTransaction", {}, world=WORLD, request_id=REQUEST, expected_revision=2)


def test_rejects_foreign_failed_receipt_before_trusting_error_and_never_echoes_token():
    def execute(args):
        return {**receipt(args, {"message": TOKEN}, error="OBJECT_NOT_FOUND"), **change}
    change = {}
    with make_client(execute) as client:
        with pytest.raises(WorldOperationError, match="INVALID_MCP_RESPONSE") as failed:
            client.execute("scene.transformTransaction", {}, world=WORLD, request_id=REQUEST, expected_revision=2)
        assert TOKEN not in str(failed.value)
        assert failed.value.receipt is None
        change.update({"data": {"rolledBack": True}, "worldSessionId": OTHER})
        with pytest.raises(WorldOperationError, match="INVALID_OPERATION_RESULT"):
            client.execute("scene.transformTransaction", {}, world=WORLD, request_id=REQUEST, expected_revision=2)
        change["worldSessionId"] = WORLD
        with pytest.raises(WorldOperationError, match="OBJECT_NOT_FOUND") as rolled_back:
            client.execute("scene.transformTransaction", {}, world=WORLD, request_id=REQUEST, expected_revision=2)
        assert rolled_back.value.receipt.data == {"rolledBack": True}
        assert rolled_back.value.request_id == REQUEST


def test_never_replays_timed_out_write_and_exposes_correlating_request_id():
    calls = []

    def execute(args):
        calls.append(args)
        raise httpx.ReadTimeout("untrusted error " + TOKEN)

    with make_client(execute) as client:
        with pytest.raises(WorldOperationError, match="TIMEOUT") as err:
            client.transform_transaction(WORLD, [], expected_revision=4)
    assert len(calls) == 1
    assert err.value.request_id == calls[0]["requestId"]
    assert TOKEN not in str(err.value)


@pytest.mark.parametrize("url", [
    "http://example.net/mcp", "https://user:pw@example.net/mcp",
    "https://example.net/mcp?", "https://example.net/mcp#", "https://example.net\\mcp", "file:///tmp/mcp",
])
def test_disallows_insecure_or_ambiguous_endpoints(url):
    with pytest.raises(WorldOperationError, match="INVALID_MCP_URL"):
        WorldClient(url=url, token=TOKEN)


def test_authorization_redirects_and_external_client_ownership():
    requests = []

    def receive(request):
        requests.append(request)
        return httpx.Response(302, headers={"Location": "https://other.example/mcp"})

    with httpx.Client(transport=httpx.MockTransport(receive), follow_redirects=True) as client:
        with pytest.raises(WorldOperationError, match="MCP_TRANSPORT_ERROR") as error:
            WorldClient(client=client, token=TOKEN)
        assert error.value.http_status == 302 and len(requests) == 1
        assert not client.is_closed
    with httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(401))) as client:
        with pytest.raises(WorldOperationError, match="AUTHENTICATION_FAILED"):
            WorldClient(client=client, token=TOKEN)


@pytest.mark.parametrize("specs", [
    [SPECS[0], SPECS[0]],
    [{**SPECS[0], "supportsExpectedRevision": "false"}],
    [{**SPECS[0], "worldSessionId": "other"}],
])
def test_rejects_malformed_catalog(specs):
    with pytest.raises(WorldOperationError, match="INVALID_OPERATION_CATALOG"):
        make_client(lambda _: None, specs=specs)


def test_jsonrpc_requires_correlated_id():
    transport = httpx.MockTransport(lambda _: httpx.Response(200, json={
        "jsonrpc": "2.0", "id": "wrong", "result": {},
    }))
    with httpx.Client(transport=transport) as client:
        with pytest.raises(WorldOperationError, match="INVALID_MCP_RESPONSE"):
            WorldClient(client=client, token=TOKEN)


def test_snapshot_retries_only_changed_read_pages():
    reads = []

    def execute(args):
        if args["operation"] == "world.status":
            return receipt(args, {"worldSessionId": WORLD})
        offset = args["params"]["offset"]
        reads.append(offset)
        revision = 6 if len(reads) == 1 else 7
        return receipt(args, {
            "schema": "agentscape.scene-object-page", "schemaVersion": 1, "revision": revision,
            "total": 2, "offset": offset, "objects": [{"id": f"r{revision}-{offset}"}],
            "nextOffset": 1 if offset == 0 else None,
        }, revision=revision)

    with make_client(execute) as client:
        assert client.snapshot(WORLD, page_size=1) == {
            "worldSessionId": WORLD, "revision": 7, "total": 2, "objects": [{"id": "r7-0"}, {"id": "r7-1"}],
        }
        assert reads == [0, 1, 0, 1]


@pytest.mark.parametrize("change,code", [
    ({"objects": [{"id": "duplicate"}, {"id": "duplicate"}]}, "INVALID_OBJECT_PAGE"),
    ({"objects": [{"id": "one"}]}, "INVALID_OBJECT_PAGE"),
    ({"nextOffset": 1}, "INVALID_OBJECT_PAGE"),
    ({"revision": True}, "INVALID_OBJECT_PAGE"),
    ({"projectBinding": {"runtimeId": "live"}}, "SNAPSHOT_SCOPE_UNSUPPORTED"),
    ({"total": 100001}, "SNAPSHOT_LIMIT"),
])
def test_snapshot_rejects_ambiguous_or_unbounded_projections(change, code):
    def execute(args):
        if args["operation"] == "world.status":
            return receipt(args, {"worldSessionId": WORLD})
        return receipt(args, {
            "schema": "agentscape.scene-object-page", "schemaVersion": 1, "revision": 1, "total": 2, "offset": 0,
            "objects": [{"id": "one"}, {"id": "two"}], "nextOffset": None, **change,
        }, revision=1)
    with make_client(execute) as client:
        with pytest.raises(WorldOperationError, match=code):
            client.snapshot(WORLD)


@pytest.mark.parametrize("change", [
    {"cursor": {"worldSessionId": OTHER, "revision": 7}},
    {"revisions": [7, 8], "cursor": {"worldSessionId": WORLD, "revision": 8}},
    {"revisions": [6], "hasMore": 1},
    {"revisions": [], "hasMore": True, "cursor": {"worldSessionId": WORLD, "revision": 5}},
    {"status": "snapshot-required", "revisions": [6]},
])
def test_revisions_reject_gap_foreign_reset_with_changes_or_stalled_cursor(change):
    def execute(args):
        return receipt(args, {"status": "ok", "cursor": {"worldSessionId": WORLD, "revision": 6},
                              "revisions": [6], "hasMore": False, **change})
    with make_client(execute) as client:
        with pytest.raises(WorldOperationError, match="INVALID_REVISION_PAGE"):
            client.revisions(WORLD, after={"worldSessionId": WORLD, "revision": 5})


class Chunks(httpx.SyncByteStream):
    def __init__(self, chunks):
        self.chunks = chunks
        self.closed = False

    def __iter__(self):
        yield from self.chunks

    def close(self):
        self.closed = True


def stream_client(chunks, *, status=200, mime="application/x-ndjson; charset=utf-8"):
    stream = Chunks(chunks)
    requests = []
    fallback = transport(lambda args: receipt(args, {}))

    def receive(request):
        if request.url.path != "/world-events":
            return fallback.send(request)
        requests.append(request)
        assert request.headers["authorization"] == "Bearer " + TOKEN
        assert request.headers["accept"] == "application/x-ndjson"
        assert request.method == "POST"
        return httpx.Response(status, headers={"content-type": mime}, stream=stream)

    return WorldClient(token=TOKEN, client=httpx.Client(transport=httpx.MockTransport(receive))), stream, requests


def wire_page(revision, revisions, *, status="ok", more=False, world=WORLD):
    return json.dumps({"status": status, "cursor": {"worldSessionId": world, "revision": revision},
                       "revisions": revisions, "hasMore": more}).encode()


def test_watch_push_parses_split_chunks_heartbeats_crlf_and_terminal_error():
    first, second = wire_page(7, []), wire_page(8, [8])
    client, stream, requests = stream_client([first[:3], first[3:] + b"\r\n\n", second + b"\n",
                                              b'{"error":"SESSION_CLOSED"}\n'])
    with client, client.watch_revisions(WORLD, after={"worldSessionId": WORLD, "revision": 7}) as pages:
        assert next(pages)["revisions"] == []
        assert next(pages)["revisions"] == [8]
        with pytest.raises(WorldOperationError, match="SESSION_CLOSED"):
            next(pages)
    assert stream.closed and len(requests) == 1
    assert json.loads(requests[0].content) == {
        "worldSessionId": WORLD, "after": {"worldSessionId": WORLD, "revision": 7}, "limit": 32,
    }


def test_watch_cleanup_does_not_require_exhausting_stream():
    client, stream, _ = stream_client([wire_page(1, [], status="snapshot-required") + b"\n"])
    with client:
        with client.watch_revisions(WORLD) as pages:
            assert next(pages)["status"] == "snapshot-required"
            assert not stream.closed
        assert stream.closed


@pytest.mark.parametrize("chunks,code", [
    ([], "REVISION_STREAM_DISCONNECTED"),
    ([b"X" * 8193], "INVALID_REVISION_STREAM"),
    ([b'{"unfinished":'], "INVALID_REVISION_STREAM"),
    ([b"not JSON\n"], "INVALID_REVISION_STREAM"),
    ([b"\xff\n"], "INVALID_REVISION_STREAM"),
    ([wire_page(7, [], status="snapshot-required", world=OTHER) + b"\n"], "INVALID_REVISION_PAGE"),
    ([wire_page(9, [9]) + b"\n"], "INVALID_REVISION_PAGE"),
])
def test_watch_invalid_frames_gaps_and_unannounced_disconnect(chunks, code):
    client, stream, requests = stream_client(chunks)
    with client, client.watch_revisions(WORLD, after={"worldSessionId": WORLD, "revision": 7}) as pages:
        with pytest.raises(WorldOperationError, match=code):
            next(pages)
    assert stream.closed and len(requests) == 1


@pytest.mark.parametrize("status,mime,code", [
    (403, "application/json", "AUTHENTICATION_FAILED"),
    (404, "application/json", "SESSION_OR_STREAM_NOT_FOUND"),
    (409, "application/json", "PROJECT_RUNTIME_QUARANTINED"),
    (429, "application/json", "REVISION_STREAM_OR_RATE_LIMIT"),
    (200, "text/html", "INVALID_REVISION_STREAM"),
])
def test_watch_rejects_unauthorized_unsupported_or_wrong_media(status, mime, code):
    client, stream, requests = stream_client([], status=status, mime=mime)
    with client, client.watch_revisions(WORLD) as pages:
        with pytest.raises(WorldOperationError, match=code):
            next(pages)
    assert stream.closed and len(requests) == 1
