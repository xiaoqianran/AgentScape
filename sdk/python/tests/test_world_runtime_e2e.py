"""Opt-in test against this checkout's real authenticated headless MCP runtime.

Set AGENTSCAPE_TEST_WORLD_MCP=1 and install the repository's Node dependencies.
"""

import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import threading
from time import sleep
from uuid import uuid4

import pytest

from agentscape import WorldClient, WorldOperationError

pytestmark = pytest.mark.skipif(os.environ.get("AGENTSCAPE_TEST_WORLD_MCP") != "1",
                                reason="opt-in real Node MCP server (requires npm ci at repository root)")
ROOT = Path(os.environ["AGENTSCAPE_TEST_MCP_ROOT"]).resolve() if "AGENTSCAPE_TEST_MCP_ROOT" in os.environ else Path(__file__).resolve().parents[3]
SERVER = r"""
import { startServer } from './apps/mcp-server/main.mjs';
import { join } from 'node:path';
const root = process.env.PYTHON_MCP_TEST_ROOT;
const app = await startServer({ port:0, root, dataRoot:join(root,'assets'),
  tokens:JSON.parse(process.env.PYTHON_MCP_TEST_TOKENS),
  toolProfile:process.env.PYTHON_MCP_TEST_PROFILE,
  codeExecution:{mode:'disabled'} });
console.log(app.port);
process.stdin.resume();
process.stdin.on('end', async () => { await app.close(); });
"""


@pytest.fixture
def live_mcp(tmp_path, request):
    owner, other = uuid4().hex, uuid4().hex
    env = {**os.environ, "PYTHON_MCP_TEST_ROOT": str(tmp_path),
           "PYTHON_MCP_TEST_PROFILE": request.param,
           "PYTHON_MCP_TEST_TOKENS": json.dumps([{"identity": "owner", "token": owner},
                                                {"identity": "other", "token": other}])}
    node = shutil.which("node")
    assert node is not None, "opted in: install Node and repository dependencies"
    process = subprocess.Popen([node, "--input-type=module", "-e", SERVER], cwd=ROOT, env=env,
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    ready: queue.Queue[str] = queue.Queue()
    threading.Thread(target=lambda: ready.put(process.stdout.readline()), daemon=True).start()
    try:
        port = ready.get(timeout=20).strip()
        assert port.isdecimal(), "MCP runtime failed to start (installed Node dependencies required)"
        yield f"http://127.0.0.1:{port}/mcp", owner, other
    finally:
        process.stdin.close()
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
        process.stdout.close()
        process.stderr.close()


@pytest.mark.parametrize("live_mcp", ["full", "scene"], indirect=True)
def test_world_operations_reconnect_snapshot_revision_and_transaction(live_mcp, request):
    url, token, other = live_mcp
    profile = request.node.callspec.params["live_mcp"]
    with WorldClient(url=url, token=token) as client:
        names = {op.name for op in client.operations()}
        assert len(names) == (32 if profile == "full" else 28)
        assert {"world.create", "world.close", "world.revisions", "query.objects",
                "scene.transformTransaction", "object.patchTransform", "simulation.step",
                "commerce.status", "commerce.mutate"} <= names
        assert ({"world.save", "world.restore", "asset.inspect", "asset.list"} <= names) == (profile == "full")
        world = client.execute("world.create").data["worldSessionId"]
        initial = client.revisions(world).data
        before = client.snapshot(world, page_size=1)
        assert initial["status"] == "snapshot-required"
        assert before["revision"] == initial["cursor"]["revision"]
        assert before["total"] >= 4
        request_id = str(uuid4())
        edits = [{"id": "cup_01", "transform": {"position": [3, 2, 7]}},
                 {"id": "table_01", "transform": {"position": [5, 2, 7]}}]
        write = client.transform_transaction(world, edits, expected_revision=before["revision"], request_id=request_id)
        assert write.revision == before["revision"] + 1
        assert write.mutation == "committed" and write.data["appliedCount"] == 2
    with WorldClient(url=url, token=token) as client:
        # Connection lifecycle is independent of the headless world.
        replay = client.transform_transaction(world, edits, expected_revision=before["revision"], request_id=request_id)
        assert replay == write
        advanced = client.revisions(world, after=initial["cursor"], limit=1).data
        assert advanced["revisions"] == [write.revision] and not advanced["hasMore"]
        fresh = client.snapshot(world, page_size=1)
        assert fresh["revision"] == write.revision
        assert next(obj for obj in fresh["objects"] if obj["id"] == "cup_01")["transform"]["position"] == [3, 2, 7]
        with WorldClient(url=url, token=other) as foreign:
            with pytest.raises(WorldOperationError, match="SESSION_NOT_FOUND"):
                foreign.snapshot(world)
        stepped = client.step(world, 2)
        assert stepped.data["value"]["advanced"] == 2
        assert client.execute("world.close", world=world).ok
        with pytest.raises(WorldOperationError, match="SESSION_NOT_FOUND"):
            client.snapshot(world)


@pytest.mark.parametrize("live_mcp", ["full", "scene"], indirect=True)
def test_world_physics_navigation_live_catalog(live_mcp):
    url, token, other = live_mcp
    with WorldClient(url=url, token=token) as client:
        names = {op.name for op in client.operations()}
        assert {"physics.inspect", "navigation.preview", "navigation.diagnose", "navigation.move"} <= names
        world = client.execute("world.create").data["worldSessionId"]
        try:
            actor = "agent_01"
            command = {"actor": actor, "position": [4, 0, 2]}
            before = client.execute("physics.inspect", {"id": actor}, world=world)
            assert before.data["source"] == "solver" and before.data["motion"] is not None
            preview = client.execute("navigation.preview", command, world=world)
            assert preview.data["reachable"] and len(preview.data["path"]) > 1
            assert preview.revision == before.revision
            assert client.execute("navigation.diagnose", command, world=world).data["status"] == "reachable"
            with pytest.raises(WorldOperationError, match="REVISION_REQUIRED"):
                client.execute("navigation.move", command, world=world)
            with WorldClient(url=url, token=other) as foreign:
                with pytest.raises(WorldOperationError, match="SESSION_NOT_FOUND"):
                    foreign.execute("physics.inspect", {"id": actor}, world=world)
            request_id = str(uuid4())
            accepted = client.execute("navigation.move", command, world=world,
                                      expected_revision=preview.revision, request_id=request_id)
            assert accepted.data["status"] == "running" and accepted.verification is None
            assert client.execute("navigation.move", command, world=world,
                                  expected_revision=preview.revision, request_id=request_id) == accepted
            for _ in range(100):
                try:
                    outcome = client.execute("task.status", {"jobId": accepted.data["id"]}, world=world)
                except WorldOperationError as error:
                    if error.code != "SESSION_BUSY":
                        raise
                else:
                    if outcome.data["status"] != "running":
                        break
                sleep(0.02)
            else:
                pytest.fail("navigation did not reach a terminal status")
            assert outcome.data["status"] == "succeeded"
            assert outcome.verification["status"] == "verified"
            x, _, z = client.execute("physics.inspect", {"id": actor}, world=world).data["position"]
            assert (x - 4) ** 2 + (z - 2) ** 2 < 0.3 ** 2
        finally:
            client.execute("world.close", world=world)


@pytest.mark.parametrize("live_mcp", ["scene"], indirect=True)
def test_world_watch_live_push_resume_and_close(live_mcp):
    url, token, other = live_mcp
    with WorldClient(url=url, token=token, timeout=8) as client:
        world = client.execute("world.create").data["worldSessionId"]
        with WorldClient(url=url, token=other, timeout=8) as foreign:
            with foreign.watch_revisions(world) as pages:
                with pytest.raises(WorldOperationError, match="SESSION_OR_STREAM_NOT_FOUND"):
                    next(pages)
        with client.watch_revisions(world, limit=1) as pages:
            first = next(pages)
            assert first["status"] == "snapshot-required"
            before = client.snapshot(world)
            assert first["cursor"]["revision"] == before["revision"]
            client.execute("object.create", {"id": "first_cup", "asset": "builtin://cup"}, world=world)
            pushed = next(pages)
            assert pushed["status"] == "ok" and pushed["revisions"] == [before["revision"] + 1]
        client.execute("object.create", {"id": "second_cup", "asset": "builtin://cup"}, world=world)
        with client.watch_revisions(world, after=pushed["cursor"], limit=1) as pages:
            backlog = next(pages)
            assert backlog["revisions"] == [before["revision"] + 2]
            client.execute("world.close", world=world)
            with pytest.raises(WorldOperationError, match="SESSION_CLOSED"):
                next(pages)

@pytest.mark.parametrize("live_mcp", ["scene"], indirect=True)
def test_discover_then_invoke_capability_at_observed_revision(live_mcp):
    url, token, _ = live_mcp
    with WorldClient(url=url, token=token) as client:
        world = client.execute("world.create").data["worldSessionId"]
        try:
            actor, target = "agent_01", "cabinet_01"
            revision = client.execute("query.objects", {"limit": 1}, world=world).revision
            inspected = client.execute("object.inspect", {"id": target, "actor": actor}, world=world)
            door = next(c for c in inspected.data["capabilities"] if c["name"] == "open" and c.get("partName") == "door")
            params = {"interaction": {"action": "invoke", "actor": actor, "target": target,
                                      "name": door["name"], "partName": door["partName"], "source": door["source"]}}
            with pytest.raises(WorldOperationError, match="REVISION_CONFLICT"):
                client.execute("scene.interact", params, world=world, expected_revision=revision + 1)
            job = client.execute("scene.interact", params, world=world, expected_revision=revision)
            assert job.data["status"] == "running" and job.verification is None
            terminal = client.wait_task(world, job.data["id"], timeout=10)
            assert terminal.data["status"] == "succeeded" and terminal.verification["status"] == "verified"
        finally:
            client.execute("world.close", world=world)


@pytest.mark.parametrize("live_mcp", ["full"], indirect=True)
def test_create_retry_and_typed_wait_helpers(live_mcp):
    url, token, other = live_mcp
    with WorldClient(url=url, token=token) as client:
        request = str(uuid4())
        created = client.execute("world.create", request_id=request)
        world = created.data["worldSessionId"]
        with WorldClient(url=url, token=token) as recovered:
            assert recovered.execute("world.create", request_id=request) == created
            assert len(recovered.execute("world.list").data["sessions"]) == 1
            plan = recovered.prepare_update(world, "cup_01", {"position":[3,2,7]})
            options = plan["options"]
            first = recovered.execute(plan["operation"], plan["params"], world=options["world"],
                                      expected_revision=options["expectedRevision"], request_id=options["requestId"])
            assert recovered.execute(plan["operation"], plan["params"], world=options["world"],
                                     expected_revision=options["expectedRevision"], request_id=options["requestId"]) == first
            before = recovered.inspect_physics(world, "agent_01")
            route = recovered.preview_navigation(world, "agent_01", [4, 0, 2])
            assert route.data["reachable"]
            assert recovered.diagnose_navigation(world, "agent_01", [4, 0, 2]).data["status"] == "reachable"
            job = recovered.navigate(world, "agent_01", [4, 0, 2], expected_revision=before.revision)
            terminal = recovered.wait_task(world, job.data["id"], timeout=10)
            assert terminal.data["status"] == "succeeded" and terminal.verification["status"] == "verified"
            with pytest.raises(WorldOperationError) as error:
                recovered.execute("object.create", {"id": "bad", "asset": "builtin://cup", "unknownSecret": "sentinel"}, world=world)
            assert error.value.code == "INVALID_ARGUMENTS" and error.value.receipt.issues
            recovered.execute("world.close", world=world)


@pytest.mark.parametrize("live_mcp", ["scene"], indirect=True)
def test_commerce_live_catalog(live_mcp):
    url, token, other = live_mcp
    with WorldClient(url=url, token=token) as client:
        names = {op.name for op in client.operations()}
        assert {"commerce.status", "commerce.mutate"} <= names
        world = client.execute("world.create").data["worldSessionId"]
        try:
            assert client.execute("commerce.status", world=world).data["value"] == {"configured": False}
            setup = {"operation": "setup", "inventory": [
                {"ownerId": "cabinet_01", "itemId": "tea", "quantity": 2, "capacity": 2}
            ], "recipes": [{"productId": "tea", "stationId": "cabinet_01", "assetId": "cup",
                            "inputs": [{"itemId": "tea", "quantity": 1}], "durationTicks": 0,
                            "outputOffset": [1, 1, 0]}]}
            request_id = str(uuid4())
            receipt = client.execute("commerce.mutate", setup, world=world, request_id=request_id)
            assert receipt.data["value"]["configured"] is True
            assert client.execute("commerce.mutate", setup, world=world, request_id=request_id) == receipt
            with WorldClient(url=url, token=other) as foreign:
                with pytest.raises(WorldOperationError, match="SESSION_NOT_FOUND"):
                    foreign.execute("commerce.status", world=world)
            assert client.execute("commerce.status", world=world).data["value"]["inventory"][0]["available"] == 2
        finally:
            client.execute("world.close", world=world)
