# World provenance: opt-in local diagnostic (P0)

Use the managed Engine scene returned by `AgentScape.open` (or the source host):

```js
import { mountSceneProvenance } from 'agentscape3d-engine';
const evidence = mountSceneProvenance(scene, { limit: 512 });
// Mount normal world plugins and run/edit the scene.
const history = evidence.explain({ subject: 'receiver' });
evidence.dispose();
```

The handle is an explicit trusted local owner binding. No new remote MCP operation,
resident permission, state owner, behavior or saved-document command is introduced.
No recorder is installed by default. It observes selected facts, not all events.

## First covered evidence

- `scene.edit-committed`: successful revision-changing managed add, remove or
  transform through the normal scene edit path. Not a proof of a physical effect.
- `surface.exposure`: real single-point vertical raycast including its nearest hit
  and existing collider provenance, or an explicitly authored/configured value.
  `related` identifies the observed runtime incarnation of a blocker, if one exists.
- `surface.moisture`: the existing per-instance moisture integration, with interval
  endpoints, sample count, measured uptake/drying rate ranges and before/after
  wetness. Parent references identify the input exposure interval and earlier
  moisture interval if retained. First and last exposure samples are recorded,
  not every raycast. Group limits are 60 samples or a change in exposed status or
  blocker identity. A changed condition emits the first sample immediately.
- `surface.sample-unavailable`: missing physical input; no invented wet/dry result.
- `interaction.verified`: projection of the existing verified interaction receipt identity and scope (including whether physics verification was reported). No raw results or unverified attempts; no new success semantics.

The interval entry's top-level tick is the publication tick; its evidence start/end
ticks locate the actual sampling interval. A currently accumulating interval may
not yet be present in the read-only history. The live surface handle remains the
owner of the actual current value. `latestTick` is the latest journal record,
not a guarantee of complete coverage at that tick.

## Interpretation

`explain` selects the current exact entity incarnation or an explicit
`{subject, incarnation}` from a prior response, and traverses only explicit
earlier parent references from the same epoch. Related observations of a blocker
are relevant context, not evidence that its latest edit uniquely caused a hit.
Do not derive cause merely because two entries have neighboring ticks or
revisions. The single vertical point does not establish whole-object coverage,
weather propagation, plant water collection, resident awareness or reasoning.

Archives have bounded retention (512 default, max 2048 entries, max 2 million
conservative serialized UTF-16 bytes; individual evidence limited to 4096 UTF-16
code units). `dropped` counts discarded entries, `gaps` counts rejected records,
`missing` lists requested but evicted parents, and `truncated` marks query
limit omission. These are retention/evidence indicators, not accuracy metrics.
No recording completeness or heap-size guarantee is made.

Restore/reset/environment replacement/disposal stop the archive, rather than
pretend the previous identity/time line continues. The closed archive remains
queryable by a previously returned incarnation; a new mount creates a new
epoch. It is local memory only, not persisted in scene packages; it does not
alter revisions, history, physics, replay or permission. No automatic cross-epoch
links. No imported data is accepted as trusted history.

The existing TraceRecorder is still an audit log; its sequence validation and
detached observer copies protect against accidental aliasing, not cryptographic
authentication or proof of actual causation.

## Acceptance

`tests/integration/world-provenance.test.js` uses actual headless managed scene
operations and physical raycasts. A long canopy covers both adjacent receivers,
a shorter one covers only one; the uncovered receiver's wetness grows under
rain, while a canopy moved over it afterwards leaves the accumulated moisture.
The evidence identifies the real nearest physical obstacle, and a query cannot
change the world revision.

Remaining extensions are explicit domain producers (plant water/electricity,
interaction job causal linkage, rule triggers, resident observed-input decisions),
persistent archives, and an owner-only Studio view. They should attach to the
same projection, not create a new world truth or infer causal edges from the
generic EventBus.
