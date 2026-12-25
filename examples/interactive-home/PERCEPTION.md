# Home actor view

Create one `createHomePerception({api, actor, places})` per authorized actor/session.
Keep the scene facade and this adapter in trusted host code. The policy receives
the objective and `observe()`'s JSON only. To dispatch its choice, pass
`act({expectedRevision:view.revision, action:{id}, signal})` back to that same adapter.
The host must advance the scene clock (normal rendering or headless stepping).

- `places` is the public floor plan: named navigation waypoints, not target locations.
  Only labels are sent to the policy. The policy can navigate to a room and observe again.
- `objects` lists currently visible labels, kinds, distances and bearings; `holding`
  reports whether the actor is carrying something. Neither raw IDs, coordinates, private
  state, old sightings nor unrestricted command arguments are included.
- Commands are the intersection of local hints and inspected actor capabilities.
  An articulated part or observed support surface is selected by its issued action;
  unsupported argument-taking commands are omitted. `ready:after-approach` is a
  route candidate, not proof of reach. Project callbacks additionally require the observed
  target to be within 2.1 m horizontally and 1.9 m vertically of the actor's eye.
  This conservative limit is not a hand-contact test. For project-action targets the
  approach stand-off also accounts for the observed vertical FOV; navigation, moving
  occluders and changing elevation can still invalidate the next view. `approach` aims for a stand-off on the
  observed side, not an omniscient path to a hidden object.
- Every observation replaces the opaque one-use action menu. Dispatch checks
  the underlying scene revision, observes visibility again, and checks the selected
  provider/part/surface with the actor before writing. Unknown/cancelled outcomes
  do not imply rollback. Never replay them automatically.
- This is semantic perception, not computer vision. The runtime uses actor pose,
  field of view and up to three collider rays per candidate. Registered physical
  native components and managed assets can be seen; unregistered decoration is not
  an observable target. Collider visibility is not pixel-perfect optical occlusion.
  No changes to Core, protocol or editor authority are required.
