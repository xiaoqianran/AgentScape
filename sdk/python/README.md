# AgentScape Python SDK

Module work queue: [tasks.jsonl](tasks.jsonl). Tasks are aggregated by the repository planning CLI without copying their state.

The Python SDK has two independent clients:

- **WorldClient** controls an existing AgentScape runtime through the authenticated owner MCP endpoint.
- **Unified Connector** submits generation jobs and downloads assets. It does not expose Provider-private clients or credentials.

A Connector pairing token is not an MCP bearer token.

## Connector supported surface

```text
ConnectorSession
ConnectorCapabilityClient
ConnectorJobClient / ConnectorJobRunner
ConnectorArtifactTransport
ConnectorTextTo3DPipeline
Modal2DTextToImageRequestBuilder
Modal3DImageTo3DRequestBuilder
normalized Job / Artifact / capability contracts
```

`Modal2DTextToImageRequestBuilder` and `Modal3DImageTo3DRequestBuilder` describe normalized Connector requests. They are **not direct Provider clients**.

The following old APIs are intentionally removed:

```text
agentscape.providers.*
KaggleImageProvider
Modal2DProvider
Modal3DProvider
TextTo3DPipeline (direct provider composition)
reconstruct-direct CLI
AGENTSCAPE_KAGGLE_*
AGENTSCAPE_MODAL_2D_AGENT_*
Settings.modal_agent_url / modal_agent_session
```

The legacy `AGENTSCAPE_MODAL_AGENT_URL` and `AGENTSCAPE_MODAL_AGENT_SESSION` environment names are accepted only as temporary input aliases for Connector configuration; they are not exposed as SDK fields.

## Configuration

```bash
export AGENTSCAPE_CONNECTOR_URL=http://127.0.0.1:39000
export AGENTSCAPE_CONNECTOR_ORIGIN=http://localhost:3000
export AGENTSCAPE_CONNECTOR_PAIRING_TOKEN=...
```

On Windows, the SDK may discover a short-lived Connector handoff from Credential Manager when no explicit Connector URL is configured.

## CLI

This Python CLI is for generation. For Node world-control commands use `npx agentscape3d-engine doctor` explicitly if both packages provide an `agentscape` executable on PATH.

```bash
agentscape probe
agentscape image "a red apple" --output reference.png
agentscape create "a red apple" --model <capability-model> --output-dir artifacts/latest
```

All generation work flows through one paired Connector session and normalized capability / Job / Artifact contracts.

## Control a world from Python

Install from the repository with `uv sync --directory sdk/python --frozen --extra dev`, or install the
built `agentscape-client` wheel. Start the AgentScape owner MCP service (see the
[MCP setup](../../apps/mcp-server/README.md)). Configure `AGENTSCAPE_MCP_TOKEN` privately.
`AGENTSCAPE_MCP_URL` defaults to `http://127.0.0.1:39015/mcp`; use HTTPS outside loopback.

```python
from uuid import uuid4

from agentscape import WorldClient

with WorldClient() as client:
    world = client.execute("world.create").data["worldSessionId"]
    try:
        # Start the managed revision journal before taking the initial snapshot.
        client.revisions(world)
        snapshot = client.snapshot(world, page_size=100)
        request_id = str(uuid4())  # Save alongside the input for explicit recovery.
        result = client.transform_transaction(
            world,
            [
                {"id": "cup_01", "transform": {"position": [3, 2, 7]}},
                {"id": "table_01", "transform": {"position": [5, 2, 7]}},
            ],
            expected_revision=snapshot["revision"],
            request_id=request_id,
        )
        print(result.mutation, result.revision)
        page = client.revisions(
            world, after={"worldSessionId": world, "revision": snapshot["revision"]},
        ).data
        if page["status"] == "snapshot-required":
            snapshot = client.snapshot(world)
        else:
            print(page["revisions"], page["hasMore"])
    finally:
        client.execute("world.close", world=world)
```

`operations()` lists the same version 1 catalog and JSON schemas used by the Node SDK and CLI.
`execute(name, params, world=..., request_id=..., expected_revision=...)` works for every
operation exposed by that catalog, including save/restore, undo/redo, object edits and task state.
The server owns schema and permission checks. The Python SDK does not duplicate them or enable
owner operations on restricted agent/actor routes.

A `WorldReceipt` carries the validated operation, correlation IDs, and optional revision,
mutation and verification. `WorldOperationError` carries a safe `.code`, `.request_id`, and
the validated `.receipt` if the server returned one. A timed-out write may still have committed.
**Do not blindly retry an edit.** Read the authoritative state first, then reuse the same request
ID and input only where the operation supports replay.

Closing the HTTP client does not close the world. Reopen `WorldClient` with the same authorized
identity and use the saved world ID to read a new snapshot or resume revision reads. A snapshot
is a revision-checked managed object projection, not a series of physics frames. Live Studio
project projections and a general-purpose, older MCP server are not supported by this client.
The selected AgentScape runtime must expose the modern owner MCP v1 world adapter.

For actual server push rather than polling, use the owner MCP runtime with the sibling
`/world-events` endpoint:

```python
# world is an existing headless world, cursor is the last processed page's cursor.
with client.watch_revisions(world, after=cursor) as pages:
    for page in pages:
        if page["status"] == "snapshot-required":
            snapshot = client.snapshot(world)
            cursor = {"worldSessionId": world, "revision": snapshot["revision"]}
            break  # Open a fresh watch from the snapshot's cursor.
        # Managed changes invalidate a cached projection; they are not object deltas.
        consume_invalidations(page["revisions"])
        cursor = page["cursor"]
```

A blank server heartbeat is not a revision. Leaving the context releases the stream. On
`REVISION_STREAM_DISCONNECTED`, reconnect explicitly using the last fully processed cursor.
`SESSION_CLOSED` or `PROJECT_RUNTIME_QUARANTINED` is terminal for that stream. The stream
reports managed revisions only, not physical frames, and does not keep an otherwise idle
world alive.

To run the real loopback integration tests, install the root Node dependencies with `npm ci`,
then run `AGENTSCAPE_TEST_WORLD_MCP=1 uv run --directory sdk/python --frozen --extra dev pytest -q tests/test_world_runtime_e2e.py`.
On PowerShell, set `$env:AGENTSCAPE_TEST_WORLD_MCP = '1'` before the `uv run` command.

For installations alongside the Node CLI, use the additive `agentscape-python` command for Python generation tools (the old `agentscape` alias remains). `WorldClient.inspect_physics`, `preview_navigation`, `diagnose_navigation`, `navigate`, and `wait_task` are direct convenience methods. The wait timeout is local: it never cancels a remote task.
