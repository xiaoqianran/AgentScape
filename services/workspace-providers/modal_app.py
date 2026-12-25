"""Optional CPU-only deployment of the single-owner sample. Importing does not deploy."""
import subprocess
from pathlib import Path

import modal

ROOT = Path(__file__).resolve().parents[2]
# Provider-local version; importing the deployed container must not read a host checkout.
PLAYWRIGHT = "1.65.1"
REMOTE = "/opt/agentscape-desk"
app = modal.App("agentscape-desk-preview")
image = (
    modal.Image.from_registry("node:24-bookworm-slim", add_python="3.12")
    .workdir(REMOTE)
    .run_commands(
        f"npm install --no-audit --no-fund --ignore-scripts --save-exact playwright@{PLAYWRIGHT}",
        "./node_modules/.bin/playwright install --with-deps --only-shell chromium",
    )
)
# Deliberately do not mount the workspace, private documents, environment files or user browser.
for filename in (
    "sdk/extras/workspace.js", "sdk/extras/package.json",
    "services/workspace-providers/http-server.mjs",
    "services/workspace-providers/local-browser.mjs",
    "services/workspace-providers/run-desk.mjs",
):
    image = image.add_local_file(ROOT / filename, f"{REMOTE}/{filename}", copy=True)


@app.function(
    image=image, cpu=1, memory=1024, max_containers=1, scaledown_window=90,
    secrets=[modal.Secret.from_name("agentscape-screen", required_keys=["AGENTSCAPE_SCREEN_TOKEN"])],
)
@modal.web_server(8787, requires_proxy_auth=True, startup_timeout=120)
def desk():
    # Modal's proxy authenticates clients before they reach this container; the Node service
    # separately requires the application grant. All browser content is offline/host-provided.
    subprocess.Popen([
        "node", "--input-type=module", "-e",
        'import {runDesk} from "./services/workspace-providers/run-desk.mjs"; await runDesk({host:"0.0.0.0"});',
    ], cwd=REMOTE)
