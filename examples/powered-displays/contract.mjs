import assert from 'node:assert/strict';
import { Mesh, MeshBasicMaterial, PlaneGeometry, Scene } from 'three';
import { attach } from 'agentscape3d/core';
import { displayPlugin, displayStateCodec } from 'agentscape3d-extras/display';
import { powerPlugin } from './power.js';

const scene = new Scene(), world = attach(scene), controls = new Map();
const meshes = ['living-tv','hall-board'].map(id => {
  const mesh=new Mesh(new PlaneGeometry(),new MeshBasicMaterial());
  scene.add(mesh); return {id,mesh,material:mesh.material};
});
const devices=[];
const removeDisplays=world.use(displayPlugin,mount => {
  for(const item of meshes) devices.push({...item,display:mount(item.mesh)});
});
let removePower=world.use(powerPlugin,{devices,controls});
assert.equal(world.hasCapability('example.power'),true);
assert.deepEqual(world.list().map(({actions})=>actions.map(a=>a.name)),[['setPower'],['setPower']]);
const oldGrant=controls.get('living-tv');
await oldGrant(false);
assert.equal(world.inspect('hall-board').state.visible,true);
await assert.rejects(oldGrant('false'),/boolean/);
assert.equal(world.inspect('living-tv').state.visible,false);
// No network API: only the trusted host gets world and its control map.
// The guests' observational view is data, not a callable authority.
const guestView=JSON.parse(JSON.stringify(world.inspect('living-tv')));
assert.deepEqual(guestView.state,{visible:false});
assert.throws(()=>guestView.actions[0].execute(true),TypeError);
assert.equal(meshes[0].mesh.material.visible,false);
const saved=JSON.parse(JSON.stringify(world.inspect('living-tv').state));
assert.throws(()=>displayStateCodec.parse({...saved,principal:'owner'}),/Invalid/);
assert.throws(removeDisplays); // dependency cannot be unloaded while a consumer uses it
removePower(); assert.equal(controls.size,0); assert.equal(meshes[0].mesh.material.visible,true);
assert.equal(world.inspect('living-tv'),null); assert.equal(world.hasCapability('example.power'),false);
devices[0].initial=saved;
removePower=world.use(powerPlugin,{devices,controls});
await assert.rejects(oldGrant(true)); // same id AND same mesh do not revive a revoked control
assert.equal(world.inspect('living-tv').state.visible,false);
assert.deepEqual(await controls.get('living-tv')(true),{visible:true});
removePower(); removeDisplays();
for(const {mesh,material} of meshes) { assert.equal(mesh.material,material); mesh.geometry.dispose(); material.dispose(); }
world.dispose();
console.log('PASS: independent Core/Extras devices, isolated power, validation, save/restore, stale control, material ownership');
