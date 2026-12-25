import json
import os
import subprocess
import sys
from uuid import uuid4
from pathlib import Path
import modal
from provider import Principal, resident_storage_path

if sys.argv[1:] != ["--live"]:
    raise SystemExit("Explicit --live required")

suffix=uuid4().hex[:12]
app_name="as-computer-volume-smoke-"+suffix
volume_name="as-computer-volume-smoke-"+suffix
print(json.dumps({"app_name":app_name,"volume_name":volume_name}),flush=True)
# Unique test-only resources. Not a deployment or a user's production volume.
app=modal.App.lookup(app_name,create_if_missing=True)
print(json.dumps({"app_id":app.app_id}),flush=True)
volume=modal.Volume.from_name(volume_name,create_if_missing=True,version=2)
volume.hydrate()
print(json.dumps({"volume_id":volume.object_id}),flush=True)
env={**os.environ,"MODAL_HOST_PYTHON":sys.executable,
     "AGENTSCAPE_MODAL_APP":app_name,"AGENTSCAPE_MODAL_VOLUME":volume_name}
subprocess.run(["node",str(Path(__file__).with_name("smoke-volume-live.mjs")),"--live"],
               check=True,env=env,timeout=180)
expected={
    "alice":{"project/index.html":b"<h1>Alice</h1>","project/private.bin":bytes([0,1,255,42]),"counter.txt":b"4"},
    "bob":{"project/index.html":b"<h1>Bob</h1>","project/private.bin":bytes([2,3,4]),"counter.txt":b"10"},
}
import hashlib
for actor,files in expected.items():
    root=resident_storage_path(Principal("volume-smoke",actor,"verify"))
    for path,value in files.items():
        data=b"".join(volume.read_file(root+"/"+path))
        assert data==value,(actor,path)
        print(json.dumps({"actor":actor,"path":path,"bytes":len(data),"sha256":hashlib.sha256(data).hexdigest()}),flush=True)
print(json.dumps({"readback_verified":True,"volume_files":[e.path for e in volume.listdir("/",recursive=True)]}),flush=True)
# Cleanup is deliberately external: stop the exact App, check no active guests,
# verify the printed Volume ID, then delete only this generated test Volume.
