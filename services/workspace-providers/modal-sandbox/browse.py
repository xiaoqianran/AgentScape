"""Trusted host launcher. No private volume or project mounted."""
import sys
from pathlib import Path
from urllib.parse import urlsplit
import modal

app, url = sys.argv[1:]
target = urlsplit(url)
if target.scheme != "https" or not target.hostname or target.username or target.password or target.port not in (443, None):
    raise ValueError("HTTPS only")
image = modal.Image.from_registry("mcr.microsoft.com/playwright/python:v1.56.0-noble").pip_install("playwright==1.56.0")
guest = Path(__file__).with_name("browser_guest.py").read_text(encoding="utf8")
box = modal.Sandbox.create("sleep", "75", app=modal.App.lookup(app), image=image,
                           cpu=1, memory=1024, timeout=80, include_oidc_identity_token=False,
                           outbound_policy=modal.OutboundPolicy(routes=[
                               modal.OutboundRoute.tls(domains=[target.hostname]), modal.OutboundRoute.any().block()]))
try:
    proc = box.exec("python", "-c", guest, url, timeout=40)
    result = proc.stdout.read()
    if proc.wait() != 0 or len(result) > 65536:
        raise RuntimeError("Browser failure")
    print(result)
finally:
    box.terminate()
