import { HeadlessWorldHost } from '../../apps/mcp-server/HeadlessWorldHost.js';
import { WorldCommands } from '../../modules/world/runtime/WorldCommands.js';

for (const count of [100, 1000]) for (const spacing of [8, 0.8]) {
  const host = await HeadlessWorldHost.create();
  try {
    const world = host.world;
    const commands = new WorldCommands(world);
    await world.sceneGraph.batch(async () => {
      for (let i = 0; i < count; i++) {
        await world.spawn('cup', { id: 'bench_'+i, position: [20+(i%32)*spacing, 0, Math.floor(i/32)*spacing] });
      }
    });
    const samples = [];
    let times;
    for (const [target, method, label] of [[world,'snapshot','snapshot'],[world.sceneGraph,'rebuild','graph'],[world.history,'commit','history']]) {
      const original = target[method].bind(target);
      target[method] = (...args) => {
        const start = performance.now();
        try { return original(...args); }
        finally { times[label] += performance.now()-start; }
      };
    }
    for (let i = 0; i < 23; i++) {
      times = { snapshot:0, graph:0, history:0 };
      const start = performance.now();
      await world.mutate('moveObject', () => commands.transform('bench_0',{position:[20+(i%2)*0.2,0,0]}), {}, {transformOnly:true});
      times.total = performance.now()-start;
      if (i >= 3) samples.push(times);
    }
    const metrics = {};
    for (const key of Object.keys(times)) {
      const sorted = samples.map(sample => sample[key]).sort((a,b)=>a-b);
      metrics[key] = [sorted[9],sorted[18]].map(n=>Number(n.toFixed(2)));
    }
    // Count distance checks on a separate move to keep instrumentation out of timings.
    const snapshotObject = world.spatial.snapshotObject.bind(world.spatial);
    let distanceChecks = 0;
    world.spatial.snapshotObject = id => {
      const result = snapshotObject(id);
      const {center} = result;
        const original = center.distanceTo;
        center.distanceTo = function(other) {
          distanceChecks++;
          return original.call(this, other);
        };
      return result;
    };
    await world.mutate('moveObject', () => commands.transform('bench_0',{position:[20.2,0,0]}), {}, {transformOnly:true});
    console.log(JSON.stringify({cups:count,spacing,distanceChecks,edges:world.sceneGraph.edges.size,medianAndP95Ms:metrics}));
  } finally { host.close(); }
}
