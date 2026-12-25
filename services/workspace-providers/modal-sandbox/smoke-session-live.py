"""Explicit CPU-only smoke: two guests, no persistent App or Volume."""
import json
import sys
import time
import modal
from provider import Principal, SandboxProvider

if sys.argv[1:] != ["--live"]:
    raise SystemExit("Pass --live only after authorizing two CPU Sandboxes")
app=modal.App("agentscape-private-computer-smoke")
owner=Principal("smoke","alice","one")
def print_event(**data):
    print(json.dumps(data),flush=True)

with app.run():
    print_event(app_id=app.app_id)
    provider=SandboxProvider.modal(app,interactive=True)
    begin=time.monotonic()
    with provider.open(owner) as ws:
        first=ws._sb
        print_event(first_id=first.object_id,created_s=round(time.monotonic()-begin,3))
        ws.write_text("make.mjs","import {writeFileSync} from 'node:fs';writeFileSync('answer.txt','42')")
        assert ws.run("make.mjs")==0
        ws.write_text("verify.py","from pathlib import Path\nassert Path('answer.txt').read_text()=='42'\nPath('answer.txt').write_text('43')")
        assert ws.run("verify.py")==0
        state=ws.checkpoint(["answer.txt","verify.py"])
        assert state["files"]["answer.txt"]=="43"
        print_event(reused_guest=True,checkpoint=state["files"]["answer.txt"])
    print_event(first_termination=str(first.status().state))
    begin=time.monotonic()
    with provider.open(Principal("smoke","alice","two")) as ws:
        second=ws._sb
        print_event(second_id=second.object_id,created_s=round(time.monotonic()-begin,3))
        assert second.object_id!=first.object_id
        ws.restore(state)
        ws.write_text("restore.py","from pathlib import Path\nassert Path('answer.txt').read_text()=='43'\nassert not Path('make.mjs').exists()")
        assert ws.run("restore.py")==0
        print_event(restored=True)
    print_event(second_termination=str(second.status().state))
print_event(app_context_closed=True)
