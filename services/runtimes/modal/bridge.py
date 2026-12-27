"""Private stdin/stdout bridge for the trusted Node provider. Never run inside a guest."""
import base64
from contextlib import ExitStack, redirect_stdout
import json
import re
import sys

if __name__ != "__main__" or len(sys.argv) < 3 or sys.argv[2] not in ("--jev", "--function"):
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



def remote(app_name, target, audio):
    # Stdout is strictly the protocol; SDK diagnostics must not become replies.
    reader, writer = sys.stdin.buffer, sys.stdout.buffer
    with redirect_stdout(sys.stderr):
        import modal

        call = (modal.Cls.from_name(app_name, target)().decide if audio
                else modal.Function.from_name(app_name, target))
        limit = 8 * 1024 * 1024 if audio else 65536
        while line := reader.readline(limit + 1):
            if len(line) > limit or not line.endswith(b"\n"):
                return 2
            try:
                items = json.loads(line)
                if audio and (not isinstance(items, list) or not 1 <= len(items) <= 2):
                    return 2
                result = call.remote(items)
                reply = json.dumps({"result": result}, separators=(",", ":"), allow_nan=False)
            except Exception:
                # Provider exceptions may contain account, host, or request details.
                reply = '{"error":"REMOTE_FAILED"}'
            writer.write(reply.encode("utf-8") + b"\n")
            writer.flush()
    return 0


def isolated(kind):
    import modal
    from pathlib import Path
    from urllib.parse import urlsplit
    app = modal.App.lookup(sys.argv[1], create_if_missing=False)
    if kind == '--browse':
        url = sys.argv[3]
        target = urlsplit(url)
        if target.scheme != "https" or not target.hostname or target.username or target.password or target.port not in (443, None):
            raise ValueError("HTTPS only")
        image = modal.Image.from_registry("mcr.microsoft.com/playwright/python:v1.56.0-noble").pip_install("playwright==1.56.0")
        guest = Path(__file__).with_name("browser_guest.py").read_text(encoding="utf8")
        arg, domains, seconds, memory, limit = url, [target.hostname], 40, 1024, 65536
        options = {}
    else:
        data = sys.stdin.buffer.read(100001)
        if len(data) > 100000:
            raise ValueError("Project too large")
        image = (modal.Image.from_registry("mcr.microsoft.com/playwright/python:v1.56.0-noble")
                 .apt_install("nodejs", "npm").pip_install("playwright==1.56.0"))
        guest = """
import base64,json,pathlib,subprocess,sys,re
from playwright.sync_api import sync_playwright
p=json.loads(base64.b64decode(sys.argv[1]))
for name,source in p['files'].items():
    if not re.fullmatch('[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}',name):
        raise ValueError('Bad filename')
    pathlib.Path(name).write_text(source,encoding='utf8')
for cmd in p['commands']:
    if cmd[0] not in ('python','python3','node','npm','npx','bash'):
        raise ValueError('Bad entrypoint')
    subprocess.run(cmd,timeout=65,check=True,stdout=subprocess.DEVNULL)
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page(viewport={'width':960,'height':500})
    page.goto(pathlib.Path('index.html').resolve().as_uri(),timeout=12000)
    page.wait_for_timeout(700)
    print(base64.b64encode(page.screenshot(timeout=5000)).decode())
    browser.close()
"""
        arg = base64.b64encode(data).decode()
        domains = ['registry.npmjs.org','pypi.org','files.pythonhosted.org']
        seconds, memory, limit = 145, 2048, 3000000
        options = {'workdir':'/workspace'}
    box = modal.Sandbox.create('sleep', str(seconds+35), app=app, image=image,
        cpu=1, memory=memory, timeout=seconds+35, include_oidc_identity_token=False,
        outbound_policy=modal.OutboundPolicy(routes=[
            modal.OutboundRoute.tls(domains=domains), modal.OutboundRoute.any().block()]), **options)
    try:
        proc = box.exec('python', '-c', guest, arg, timeout=seconds)
        out = proc.stdout.read()
        if proc.wait() != 0 or len(out) > limit:
            raise RuntimeError('Guest failed')
        print(out.strip())
    finally:
        box.terminate(wait=True)


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[2] in ("--browse", "--studio"):
        sys.exit(isolated(sys.argv[2]))
    if len(sys.argv) == 4 and sys.argv[2] in ("--jev", "--function"):
        sys.exit(remote(sys.argv[1], sys.argv[3], sys.argv[2] == "--jev"))
    sys.exit(session_main() if len(sys.argv) in (3, 4, 5) and sys.argv[2] == "--session" else main())
