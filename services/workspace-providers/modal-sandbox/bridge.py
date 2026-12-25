"""Private stdin/stdout bridge for the trusted Node provider. Never run inside a guest."""
from contextlib import ExitStack
import json
import re
import sys

from provider import MAX_FILES, MAX_RUNS, CompletionUnknown, Principal, SandboxProvider, filename, runtime, validate_project

WIRE_LIMIT = 4 * 1024 * 1024


def validate(request, *, allow_existing=False):
    if not isinstance(request, dict) or set(request) != {"owner", "project", "run", "export"}:
        raise ValueError("Invalid computer request")
    owner = Principal(**request["owner"])
    validate_project(request["project"])
    entries, exports = request["run"], request["export"]
    if not isinstance(entries, list) or not 1 <= len(entries) <= MAX_RUNS:
        raise ValueError("Invalid run list")
    for name in entries:
        runtime(name)
        if not allow_existing and name not in request["project"]["files"]:
            raise ValueError("Missing program")
    if not isinstance(exports, list) or len(exports) > MAX_FILES:
        raise ValueError("Invalid export list")
    if len({filename(n) for n in exports}) != len(exports):
        raise ValueError("Duplicate export")
    return owner


def run_in_workspace(ws, request):
    codes = []
    ws.restore(request["project"])
    for name in request["run"]:
        codes.append(ws.run(name))
        if codes[-1] != 0:
            break
    project = ws.checkpoint(request["export"]) if codes[-1] == 0 else None
    ws.sync()
    return {"exitCodes": codes, "project": project}


def execute(provider, owner, request):
    with provider.open(owner) as ws:
        return run_in_workspace(ws, request)


def serve(provider_factory, source, sink, *, persistent=False, profile='linux-cli'):
    """One trusted pipe, one authenticated owner, lazy guest; EOF closes it."""
    with ExitStack() as stack:
        workspace = owner = None
        while True:
            line = source.readline(WIRE_LIMIT + 1)
            if not line:
                return 0
            try:
                if len(line) > WIRE_LIMIT or not line.endswith(b"\n"):
                    raise ValueError("Invalid frame")
                request = json.loads(line)
                if profile == "linux-cli":
                    principal = validate(request, allow_existing=persistent)
                else:
                    from desktop import validate as validate_input
                    if not isinstance(request, dict) or set(request) != {"owner", "desktop"}:
                        raise ValueError("Invalid desktop request")
                    principal = Principal(**request["owner"])
                    validate_input(request["desktop"])
                if owner is not None and principal != owner:
                    raise ValueError("Principal changed")
            except (TypeError, ValueError, UnicodeError, RecursionError):
                return 2
            if workspace is None:
                owner = principal
                workspace = stack.enter_context(provider_factory().open(owner))
            if profile == "linux-cli":
                result = run_in_workspace(workspace, request)
            else:
                from desktop import request as desktop_request
                result = {"desktop": desktop_request(workspace, request["desktop"])}
            sink.write(json.dumps(result, ensure_ascii=False).encode("utf-8") + b"\n")
            sink.flush()


def session_main():
    volume_name = sys.argv[3] if len(sys.argv) >= 4 else None
    profile = sys.argv[4] if len(sys.argv) == 5 else 'linux-cli'
    if profile not in ('linux-cli','linux-desktop','windows-desktop'):
        return 2
    if volume_name is not None and not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}", volume_name):
        return 2
    def factory():
        import modal
        app = modal.App.lookup(sys.argv[1], create_if_missing=False)
        volume = modal.Volume.from_name(volume_name, create_if_missing=False, version=2) if volume_name is not None else None
        return SandboxProvider.modal(app, interactive=True, volume=volume, profile=profile)
    try:
        return serve(factory, sys.stdin.buffer, sys.stdout.buffer, persistent=volume_name is not None, profile=profile)
    except CompletionUnknown:
        return 1
    except Exception:
        return 3


def main():
    try:
        raw = sys.stdin.buffer.read(WIRE_LIMIT + 1)
        if len(raw) > WIRE_LIMIT:
            raise ValueError("Request too large")
        request = json.loads(raw)
        owner = validate(request)
    except (TypeError, ValueError, UnicodeError, RecursionError):
        return 2
    try:
        import modal
        app = modal.App.lookup(sys.argv[1], create_if_missing=False)
        result = execute(SandboxProvider.modal(app), owner, request)
        sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))
    except CompletionUnknown:
        return 1
    except Exception:
        # No allocation, or confirmed termination after a guest operation failed.
        # Never forward Modal exceptions, paths, credentials or sandbox IDs.
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(session_main() if len(sys.argv) in (3, 4, 5) and sys.argv[2] == "--session" else main())
