"""Run one creative project with no host credentials, then return only pixels."""
import base64
import json
import sys
import modal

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
box = modal.Sandbox.create("sleep", "180", app=modal.App.lookup(sys.argv[1]), image=image,
    workdir="/workspace", cpu=1, memory=2048, timeout=180, include_oidc_identity_token=False,
    outbound_policy=modal.OutboundPolicy(routes=[
        modal.OutboundRoute.tls(domains=["registry.npmjs.org","pypi.org","files.pythonhosted.org"]),
        modal.OutboundRoute.any().block()]))
try:
    proc=box.exec("python","-c",guest,base64.b64encode(data).decode(),timeout=145)
    out=proc.stdout.read()
    if proc.wait() != 0 or len(out)>3000000:
        raise RuntimeError("Project failed")
    print(out.strip())
finally:
    box.terminate()
