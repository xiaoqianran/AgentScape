# A managed piano in your own scene

Use the Engine's existing managed world, fixed-step clock, and project action
protocol. No AgentScape Life UI, audio device, renderer, or music file is
required for the key mechanism.

```js
import { AgentScape, mountScenePianoKeys } from 'agentscape3d-engine';

const model = (id, asset, position) => ({
  id, asset: 'builtin://' + asset, level: 'physical', transform: { position }
});
const scene = await AgentScape.open({
  project: {
    schema: 'agentscape.scene-project', schemaVersion: 1, name: 'Piano practice',
    environment: { type: 'builtin', id: 'monument-hall' },
    objects: [
      model('practice_piano', 'grand_piano', [0, 0, 0]),
      model('performer', 'agent', [0, 0, 1.5])
    ]
  }
});
try {
  const piano = mountScenePianoKeys(scene, { id: 'practice_piano', actorId: 'performer' });
  try {
    // This is a headless example. A rendered scene already drives its own clock.
    for (let tick = 0; tick < 30; tick++) scene.step();
    const shown = scene.inspect('practice_piano', { actor: 'performer' });
    const key = shown.capabilities.find(item => item.name === 'press_key');
    if (!key?.available) throw Error('The assigned performer must stand in the keyboard area');
    const job = scene.interact({
      action: 'invoke', actor: 'performer', target: key.target,
      source: key.source, name: key.name, args: { midi: 60, velocity: 0.7 }
    });
    for (let tick = 0; tick < 24; tick++) {
      scene.step();
      await Promise.resolve();
    }
    console.log((await scene.waitJob(job.id)).result.verification);
  } finally {
    piano.dispose();
  }
} finally {
  scene.close();
}
```

- Mount only from a trusted local host. The piano must already have fixed
  solver colliders and the actual managed grand-piano key geometry.
- Discover it through `scene.inspect` or a paired **owner** Studio session's
  `scene_observe`. Run the same request through `scene.interact` or
  `scene_interact`, and wait for a verified job. This does not add an MCP
  installation command. The default resident token still cannot use it.
  A trusted host-mounted native motion-only piano may be explicitly granted
  through the separate `trusted-device` role scope; see the
  [operation/capability boundary](../architecture/operation-capability-contract.md).
  That role discovers and invokes only the bounded diagnostic key action.
- The assigned actor's solver position must be within the keyboard area.
  MIDI 21–108 and velocity 0–1 are bounds, not a promise of future availability.
  Each key press verifies actual travel and return to rest on its own piano.
  The result is `entity-key-travel`, `timbre: 'silent'` and
  `physicsVerified: false`: key travel is measured animation, not finger
  contact, force, or audible output.
- Each instance has its own attachment and receipt. Disposal cancels an
  in-flight press and unregisters the actions without deleting the piano.
  Project callbacks aren't data in a world package; a trusted host must mount
  again after reopening one. After removing a piano, dispose the retired
  attachment before reusing its ID; adding a new object will not inherit it.
- Life's music hall uses the same key controller with its explicit browser
  audio lease and Open Grand transport. This SDK function is not a general
  score player and does not load that transport.
