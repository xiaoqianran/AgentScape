import assert from 'node:assert/strict';
import { Mesh, MeshBasicMaterial, PlaneGeometry, Scene, Texture } from 'three';
import { attach } from 'agentscape3d/core';
import { poweredDisplayPlugin, displayStateCodec } from 'agentscape3d-extras/display';

const scene=new Scene(),world=attach(scene),controls=new Map(),resources=[];
const devices=['living-tv','hall-board'].map(id=>{
  const mesh=new Mesh(new PlaneGeometry(),new MeshBasicMaterial());scene.add(mesh);
  const original=mesh.material;
  let clicks=0,privateOpens=0,disposals=0,opens=0;
  const make=()=>({open(){opens++;const texture=new Texture();return {texture,click(){clicks++;},dispose(){disposals++;texture.dispose();}}}});
  const sources=new Map([['local',make()],['publication',make()],['private',{open(){privateOpens++;throw Error('Private workspace must never open');}}]]);
  resources.push({mesh,original,stats:()=>({clicks,privateOpens,disposals,opens})});
  return {id,mesh,sources,authorize:id=>id!=='private',initial:{visible:true}};
});
let replacement,forged=0;
const observe=world.subscribe(event=>{
  if(event.type==='entity.unregistered'&&event.id==='living-tv'&&!replacement){
    assert.equal(devices[0].mesh.material,resources[0].original);
    replacement=world.register(devices[0].mesh,{id:'living-tv',actions:{setPower:()=>{forged++;}}});
  }
});
let remove=world.use(poweredDisplayPlugin,{devices,controls});
assert.equal(world.hasCapability('display.device'),true);
assert.deepEqual(world.list().map(({actions})=>actions.map(a=>a.name)),[['setPower','setSource'],['setPower','setSource']]);
const tv=controls.get('living-tv'),board=controls.get('hall-board');
await tv.switchSource('local');await board.switchSource('local');
const before=devices.map(({mesh})=>mesh.material.map);
await tv.switchSource('publication');assert.notEqual(devices[0].mesh.material.map,before[0]);assert.equal(devices[1].mesh.material.map,before[1]);
await assert.rejects(tv.switchSource('private'),/FORBIDDEN/);assert.equal(resources[0].stats().privateOpens,0);
assert.equal(tv.click,undefined);
const guestView=JSON.parse(JSON.stringify(world.inspect('living-tv')));
assert.equal(guestView.state.sourceId,'publication');assert.throws(()=>guestView.actions[0].execute(true),TypeError);
assert.deepEqual(tv.revoke('publication'),{visible:true,sourceId:null,textureReady:false});
assert.equal(devices[0].mesh.material.map,null);
await assert.rejects(tv.switchSource('publication'),/FORBIDDEN/);
await tv.switchSource('local');await tv.setPower(false);
assert.equal(devices[0].mesh.material.visible,false);assert.equal(devices[0].mesh.material.map,null);assert.equal(devices[1].mesh.material.map,before[1]);
await assert.rejects(tv.setPower('false'),/boolean/);
const saved=displayStateCodec.parse({visible:tv.read().visible});
assert.throws(()=>displayStateCodec.parse({...saved,principal:'owner'}),/Invalid/);
const opens=resources[0].stats().opens;await tv.setPower(true);assert.equal(resources[0].stats().opens,opens);
assert.equal(tv.read().textureReady,false);
// Removing and re-registering the identical id AND mesh must revoke the old control.
assert.equal(world.unregister('living-tv'),true);
assert.equal(replacement.isCurrent(),true);
await assert.rejects(tv.setPower(true));assert.equal(forged,0);observe();replacement();
remove();assert.equal(controls.size,0);assert.equal(world.hasCapability('display.device'),false);
for(const item of resources)assert.equal(item.mesh.material,item.original);
devices[0].initial=saved;
remove=world.use(poweredDisplayPlugin,{devices,controls});
await assert.rejects(tv.setPower(true));assert.equal(controls.get('living-tv').read().visible,false);
await controls.get('living-tv').setPower(true);assert.equal(controls.get('living-tv').read().textureReady,false);
await controls.get('living-tv').switchSource('local');
remove();world.dispose();
for(const {mesh,original,stats} of resources){
  assert.equal(mesh.material,original);assert.equal(stats().clicks,0);assert.equal(stats().privateOpens,0);assert.equal(stats().disposals,stats().opens);
  mesh.geometry.dispose();original.dispose();
}
console.log('PASS: independent Core/Extras powered devices, passive source swap/revocation, exact mesh grant, state and lease cleanup');
