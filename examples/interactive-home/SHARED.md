# Two agents, one public room

One trusted host owns the world and clock. Give each policy only its own port.
The agents use the existing actor perception, SceneFacade jobs, navigation and physical interactions. No network service, new ECS, or model SDK is required.

```js
const owners = [
  {actorId:'ada', principal:{}, places:adaLandmarks},
  {actorId:'ben', principal:{}, places:benLandmarks},
];
// Actors must already exist in this exact world. The same owner records bind
// each private computer context. Neither actor IDs nor principals come from a model.
const computer = createAgentComputerHost(browser,{owners});
const shared = createSharedHome({world:session.world, api:session.scene, owners, computer, drive});
const [ada,ben] = owners.map(o => shared.bind(o.principal));
const observation = await ada.observe();
const action = observation.actions.find(a => a.verb === 'pickup');
if (action) await ada.act({action:{id:action.id},expectedRevision:observation.revision});
// Later, release the host and all private workspaces before disposing the world.
shared.close();
await computer.close();
```

- `drive(run,signal)` is trusted host code that runs the operation and supplies fixed steps while an interaction needs motion. The example fixture owns an `autoStart:false` session. Do not start another clock in a host that already has one.
- Observations and world actions take turns on the existing local world scheduler. A menu is valid only for its observer. Once a physical action applies or its outcome is uncertain, both actors need fresh views. A stale menu never means “retry the last write”.
- Each policy can use its own `port.workspace({action:'open'|'observe'|'click'|'type'|'close', ...})`; neither raw browser handles nor host archive methods are exposed. Bind additional creative tools and historical memory separately to the same trusted owner; do not give a policy their registries. Owner-only study landmarks are private shortcuts, **not** locked physical rooms. World geometry can still be seen if it is in sight.
- This is single-host cooperative turn ordering. Other native writers, another scheduler instance, networking, dynamic crowd replanning and cross-world transactions are not covered. A carried parcel can be physically blocked by another actor; an unverified command never counts as a handoff. Pickup uses a kinematic anchor, not a verified finger grasp.

## Reproduce

```sh
npx vitest run tests/integration/shared-home.test.js tests/integration/shared-home-browser.test.js
```

The first test races two real actor menus for one parcel, rejects the stale attempt, then checks its transfer: A holds it, A's release produces actual solver contact **and** support geometry on the shared desk, and B takes the **same** parcel from that verified surface. Actor placement comes from navigation, not teleportation. The second test requires local Playwright Chromium (or `CHROMIUM_PATH`): A edits a private note while B's note stays empty, and both contexts are closed. No paid model or personal browser profile is used.

For an independent trial call `createSharedHomeCase()` in `dev/benchmarks/shared-home-case.js`. Hand the objective and one port to each policy, not the fixture or the judge. The trusted caller reads `verify()` and finally calls `close()`.
