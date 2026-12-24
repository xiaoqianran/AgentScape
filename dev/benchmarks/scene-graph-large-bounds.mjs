import * as THREE from 'three';
import { performance } from 'node:perf_hooks';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';
import { SpatialSystem } from '../../modules/world/runtime/systems/SpatialSystem.js';
import { SceneGraph } from '../../modules/world/runtime/graph/SceneGraph.js';

const store = new ObjectStore();
const add = (id, size, position) => {
  const object = new THREE.Mesh(new THREE.BoxGeometry(...size));
  object.position.set(...position);
  store.add(id, {id, object, manifest:{actions:[]}});
};
add('warehouse', [120,120,120], [0,0,0]);
for(let i=0;i<100;i++) add('box'+i,[.2,.2,.2],[i*8-48,0,0]);
const graph = new SceneGraph({store, spatial:new SpatialSystem({store})});
const samples = [];
for(let i=0;i<4;i++){
  global.gc?.();
  graph.invalidate();
  const start = performance.now();
  graph.update();
  const elapsed = performance.now()-start;
  global.gc?.();
  const full = {ms:elapsed, cells:graph.index.relationGrid.size, heapMiB:process.memoryUsage().heapUsed/1048576, relations:graph.list().map(e=>JSON.stringify(e)).sort()};
  store.get('warehouse').object.position.x += 1;
  graph.invalidate('warehouse');
  const moveStart = performance.now();
  graph.update();
  const moveMs = performance.now()-moveStart;
  samples.push({full, moveMs, movedRelations:graph.list().map(e=>JSON.stringify(e)).sort()});
}
console.log(JSON.stringify({node:process.version,samples}));

