"""Private stdin/stdout bridge for the trusted Node provider. Never run inside a guest."""
import json
import sys

from provider import MAX_FILES, MAX_RUNS, CompletionUnknown, Principal, SandboxProvider, filename, runtime, validate_project

WIRE_LIMIT = 4 * 1024 * 1024


def validate(request):
    if not isinstance(request, dict) or set(request) != {"owner", "project", "run", "export"}:
        raise ValueError("Invalid computer request")
    owner = Principal(**request["owner"])
    validate_project(request["project"])
    entries, exports = request["run"], request["export"]
    if not isinstance(entries, list) or not 1 <= len(entries) <= MAX_RUNS:
        raise ValueError("Invalid run list")
    for name in entries:
        runtime(name)
        if name not in request["project"]["files"]:
            raise ValueError("Missing program")
    if not isinstance(exports, list) or len(exports) > MAX_FILES:
        raise ValueError("Invalid export list")
    if len({filename(n) for n in exports}) != len(exports):
        raise ValueError("Duplicate export")
    return owner


def execute(provider, owner, request):
    codes = []
    with provider.open(owner) as ws:
        ws.restore(request["project"])
        for name in request["run"]:
            codes.append(ws.run(name))
            if codes[-1] != 0:
                break
        # A failed command never publishes a partially written artifact.
        project = ws.checkpoint(request["export"]) if codes[-1] == 0 else None
    return {"exitCodes": codes, "project": project}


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
    sys.exit(main())
