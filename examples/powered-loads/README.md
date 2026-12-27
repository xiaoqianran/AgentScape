# Optional bounded shared electric supply

A trusted host can reuse the same optional `agentscape3d-extras/power` provider for
a passive screen and a real thermal-model heater. This models a finite shared
supply (W), an all-or-nothing overload breaker, and delivered energy (J).
It is **not** a voltage/current circuit solver, wiring graph, real hardware
controller, or a new actor/MCP permission. No timers, browser, cloud, or model
runs just because it is installed.

Each bus accepts at most 32 loads. Rated power and capacity are bounded to
0.001–1,000,000 W in integer milli-watts; energy is accumulated as safe integer
milli-watt ticks and converted to joules using the one configured fixed dt.
Overload trips before energizing excess demand. Reducing demand or toggling
supply does not reset a tripped breaker. An explicit reset requires supply on,
safe armed demand, meter capacity, and verified outputs off. A device fault
attempts all outputs off, trips the breaker and reports any uncertain output
as `deliveredW:null`, without crediting energy. Cleanup failure is reported;
repair the affected trusted adapter and retry disposal. A failed admission that
cannot prove off retains an exclusive quarantined lease, trips the breaker,
and reports the uncertain delivery. It cannot be saved or re-armed; an explicit
verified reset or bus disposal releases it.

## Bind and persist

```js
import {createPowerBus, powerBusStateCodec} from 'agentscape3d-extras/power';
import {mountSceneHeater} from 'agentscape3d-engine';
const bus = createPowerBus({capacityW: 1000, fixedDt: 1/60});
const heater = mountSceneHeater(scene, {id: 'plate', watts: 750});
const heat = bus.bindLoad({
  id: 'heat', ratedW: 750, identity: heater,
  setPowered: heater.setPowered, readPowered: heater.readPowered,
  isRetired: heater.isRetired
});
const television = bus.bindLoad({
  id: 'tv', ratedW: 200, identity: display,
  setPowered: display.setPower, readPowered: () => display.read().visible
});
heat.request(true); television.request(true);
const stop = scene.subscribeSimulationStep(dt => { bus.step(dt); });
// Before save: serialize host operations, disarm all, and persist preferences.
bus.quiesce();
await scene.extensionState.set(powerBusStateCodec.id, bus.snapshot(), {required: true});
const bundle = (await scene.save()).value;
// Later: dispose the bus before retiring the underlying devices/scene.
stop(); bus.dispose(); heater.dispose(); display.dispose();
```

Here `display` is the existing passive `createDisplayDevice` handle; switching
power on does not reopen an old source or transfer private inputs. The heater
retains unrelated base heat, verifies the actual simulated node, and rejects
stale same-name replacements or a second heater on the same node. Each opaque
consumer identity may be bound to only one bus; a retired load handle cannot
retarget another registration. The optional synchronous `isRetired()` proof
allows the bus to release the exact old consumer after a managed thermal node
is removed, or after explicit verified baseline restoration. A streaming
deactivation retains that node; it turns off the heater and does not restore
power on activation. Missing, failed, async, or invalid proof is not retirement.
For a display, switch off and dispose its bus lease before disposing the display;
a detached material alone does not prove its asynchronous source lease is gone.
Callbacks are synchronous trusted host
composition, never supplied by saved JSON. Bind and issue commands only while
the scene host is writable, and unsubscribe the fixed-step listener before
disposal. The engine's existing thermal state remains authoritative.

A powered heater would otherwise be saved with its live heatPowerW. **Quiesce
before a coherent scene save**: this switches the bus contribution off without
losing requested preferences. The bus rejects `snapshot()` while a load is armed
or its off state cannot be confirmed. Register `powerBusStateCodec` with
`AgentScape.open({extensionCodecs:[powerBusStateCodec]})`, and register the same
codec on reopen. Required state fails closed if the codec is absent. A host
with several independent supplies can register distinct extension IDs with the
same validator and explicitly persist each bus.

Use `createPowerBus({capacityW:1000,snapshot: savedState})` after reading the
extension from the restored scene. Supply/breaker, requested preferences and
the energy counter survive; no source grants, device handles, callback code,
or armed state survive. The host must freshly bind exact approved devices
with matching ratings and explicitly request power. Unbound requested loads
have zero bus delivery and no known device power state. The display still
requires a separately authorized `switchSource(id)` to obtain pixels.

## Independent npm acceptance

Copy `author.mjs` and `contract-types.mts` into an external physical npm consumer
with the actual packed `agentscape3d-engine`, `agentscape3d-extras`, and Three.js
packages installed. Run `node author.mjs`. The existing `npm run sdk:verify`
gate uses its already installed consumer, checks strict public types and runs
this author test, with no additional npm install or browser matrix.

PC2 package acceptance (not npm publication): independent ceramic panel
300 W + passive notice screen 70 W, 370 J after one second, 293.452 K actual
thermal state. Save/reopen at base 2 W without delivery; explicit fresh heater
request reaches 670 J total and 293.754000000003 K. Integration also verifies
two independent circuits, actual texture lease withdrawal, unsafe reset
rejection, overload, fixed-step and integer-meter bounds, stale identity
rejection, and preservation of the old thermal base.

Temperature evidence is from the existing lumped thermal simulation, not
a measured real-world appliance or a full electrical physics model.
