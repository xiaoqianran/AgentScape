"""Host-only, optional Modal computer. No remote calls at import or construction."""
from contextlib import contextmanager
from dataclasses import dataclass
from hashlib import sha256
import json
import re
from threading import Lock

ROOT = "/workspace"
MAX_BYTES, MAX_FILES, MAX_RUNS, LIFETIME = 65536, 8, 8, 120
_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,62}")
_DOMAIN = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
# Executed only in the guest. Check the opened FD (no racy pre-stat), reject
# FIFOs/devices/symlinks and return at most one file plus its overflow sentinel.
_READ = """import os, stat, sys
fd = os.open(sys.argv[1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
with os.fdopen(fd, 'rb') as source:
    if not stat.S_ISREG(os.fstat(fd).st_mode): sys.exit(2)
    sys.stdout.buffer.write(source.read(int(sys.argv[2]) + 1))
"""


@dataclass(frozen=True)
class Principal:
    """Construct only from an authenticated host session, never from tool arguments."""
    world: str
    actor: str
    session: str

    def __post_init__(self):
        if not all(isinstance(v, str) and 0 < len(v) <= 128 for v in (self.world, self.actor, self.session)):
            raise ValueError("Invalid authenticated principal")


def resident_storage_key(owner):
    # The session expires; the canonical world and resident identity do not.
    if not isinstance(owner, Principal):
        raise ValueError("Authenticated principal required")
    return sha256(json.dumps([owner.world, owner.actor], ensure_ascii=False,
                             separators=(",", ":")).encode("utf-8")).hexdigest()


def resident_storage_path(owner):
    return "/residents/" + resident_storage_key(owner)


def filename(value):
    if not isinstance(value, str) or not _NAME.fullmatch(value):
        raise ValueError("Expected a flat project filename")
    return value


def source_bytes(value):
    if not isinstance(value, str) or len(value) > MAX_BYTES:
        raise ValueError("Project text too large")
    data = value.encode("utf-8")
    if len(data) > MAX_BYTES:
        raise ValueError("Project text too large")
    return data


def validate_project(project):
    if (not isinstance(project, dict) or set(project) != {"version", "files"} or
            type(project["version"]) is not int or project["version"] != 1 or
            not isinstance(project["files"], dict) or len(project["files"]) > MAX_FILES):
        raise ValueError("Unsupported project")
    for name, value in project["files"].items():
        filename(name)
        source_bytes(value)


def runtime(name):
    name = filename(name)
    if name.endswith(".py"):
        return ("python", "-E", "-s", name)
    if name.endswith((".js", ".mjs", ".cjs")):
        return ("node", "--", name)
    raise ValueError("Expected a Python or Node entrypoint")


class CompletionUnknown(RuntimeError):
    """Cloud resource may still be live. Do not retry."""


class SandboxProvider:
    """One provider per trusted host. No implicit deployment, retry, or provision."""
    def __init__(self, create, devnull, *, scoped=False, persistent=False, profile='linux-cli'):
        self.profile = profile
        self._create, self._devnull = create, devnull
        self._scoped, self._persistent = scoped, persistent
        self._active, self._lock = set(), Lock()

    @classmethod
    def modal(cls, app, domains=(), *, interactive=False, volume=None, profile='linux-cli'):
        import modal
        from modal.stream_type import StreamType

        # An explicit, trusted operator allowlist; no wildcards, URLs, secrets or
        # caller-controlled network arguments. TLS routes do not inject credentials.
        if volume is not None and not interactive:
            raise ValueError("Persistent Volume requires an interactive session")
        domains = tuple(domains)
        if len(domains) > 8 or any(not isinstance(d, str) or len(d) > 253 or not _DOMAIN.fullmatch(d) for d in domains):
            raise ValueError("Expected up to eight exact TLS domains")
        network = ({"outbound_policy": modal.OutboundPolicy(routes=[modal.OutboundRoute.tls(domains=domains), modal.OutboundRoute.any().block()])}
                   if domains else {"block_network": True})
        image = modal.Image.from_registry("node:24-bookworm-slim", add_python="3.12").workdir(ROOT)
        # Host closes idle sessions; cloud timers bound cost even if the host crashes.
        lifetime, idle = (900, 360) if interactive else (LIFETIME, 45)
        cpu, memory = ((0.125, 1), (128, 512)) if interactive else ((1, 1), (512, 512))
        argv, root = ("/bin/sleep", str(lifetime)), ROOT
        if profile != "linux-cli":
            from desktop import profile_config
            if not interactive or volume is None:
                raise ValueError("Desktop requires a dedicated persistent Volume")
            image, argv, root, memory = profile_config(modal, profile)
        def create(owner):
            # Modal mounts only this directory (creating it when absent).
            # A stable named guest also rejects a second live writer in the
            # same dedicated App, even after the Node/Python host restarts.
            storage = {}
            if volume is not None:
                path = resident_storage_path(owner) + ("" if profile == "linux-cli" else "/" + profile)
                storage["volumes"] = {root: volume.with_mount_options(sub_path=path)}
                storage["name"] = "resident-" + resident_storage_key(owner)[:48]
            else:
                storage["volumes"] = {}
            return modal.Sandbox.create(
                *argv, app=app, image=image, workdir=root, timeout=lifetime, idle_timeout=idle,
                cpu=cpu, memory=memory, secrets=[], include_oidc_identity_token=False,
                **storage, **network,
            )
        return cls(create, StreamType.DEVNULL, scoped=True, persistent=volume is not None, profile=profile)

    @contextmanager
    def open(self, owner):
        if not isinstance(owner, Principal):
            raise ValueError("Authenticated principal required")
        key = (owner.world, owner.actor)
        with self._lock:
            if key in self._active or len(self._active) >= 2:
                raise RuntimeError("Computer unavailable: capacity")
            self._active.add(key)
        # On ambiguous cloud creation or unsuccessful termination, keep the slot
        # reserved. Operator reconciles out of band, rather than billing a retry.
        try:
            sb = self._create(owner) if self._scoped else self._create()
        except Exception:
            raise CompletionUnknown("Sandbox allocation not confirmed") from None
        ws = _Workspace(sb, self._devnull, persistent=self._persistent)
        ws.profile = self.profile
        try:
            yield ws
        finally:
            with ws.lock:
                ws.closed = True
            try:
                sb.terminate(wait=True)
            except Exception:
                raise CompletionUnknown("Sandbox termination not confirmed") from None
            with self._lock:
                self._active.remove(key)


class _Workspace:
    """Capability handle: retain only in the authenticated request's trusted host."""
    def __init__(self, sandbox, devnull, *, persistent=False):
        self._sb, self._devnull = sandbox, devnull
        self.persistent = persistent
        self.lock, self.closed, self.runs, self.operations = Lock(), False, 0, 0

    @contextmanager
    def _guard(self):
        with self.lock:
            if self.closed:
                raise RuntimeError("Computer closed")
            if self.operations >= (480 if getattr(self, "profile", "linux-cli") != "linux-cli" else 32):
                raise RuntimeError("Computer operation quota reached")
            self.operations += 1
            yield

    def write_text(self, name, text):
        name, data = filename(name), source_bytes(text)
        with self._guard():
            self._sb.filesystem.write_bytes(data, ROOT + "/" + name)

    def read_text(self, name):
        name = filename(name)
        with self._guard():
            proc = self._sb.exec("python", "-I", "-c", _READ, name, str(MAX_BYTES),
                                 workdir=ROOT, stderr=self._devnull, timeout=5, text=False)
            data = bytearray()
            for chunk in proc.stdout:
                if len(chunk) > MAX_BYTES - len(data):
                    raise ValueError("Project text too large")
                data.extend(chunk)
            if proc.wait() != 0:
                raise ValueError("Expected a readable regular project file")
            return data.decode("utf-8")

    def run(self, name):
        argv = runtime(name)
        with self._guard():
            if self.runs >= MAX_RUNS:
                raise RuntimeError("Run quota reached")
            self.runs += 1
            return self._sb.exec(*argv, workdir=ROOT, timeout=10, stdout=self._devnull,
                                 stderr=self._devnull).wait()

    def sync(self):
        """Confirm a Volume v2 checkpoint before reporting a successful call."""
        if not self.persistent:
            return
        with self.lock:
            if self.closed:
                raise RuntimeError("Computer closed")
            code = self._sb.exec("/usr/bin/sync", ROOT, timeout=20, stdout=self._devnull,
                                 stderr=self._devnull).wait()
            if code != 0:
                raise RuntimeError("Workspace persistence not confirmed")

    def checkpoint(self, names):
        if not isinstance(names, (list, tuple)) or len(names) > MAX_FILES:
            raise ValueError("Expected at most eight project files")
        names = [filename(n) for n in names]
        if len(set(names)) != len(names):
            raise ValueError("Duplicate file")
        return {"version": 1, "files": {n: self.read_text(n) for n in names}}

    def restore(self, project):
        validate_project(project)
        for name, value in project["files"].items():
            self.write_text(name, value)
