import {expect,test} from 'vitest';
import {setImmediate} from 'node:timers/promises';
import * as THREE from 'three';
import {readFile} from 'node:fs/promises';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {assetManifests} from '../../modules/asset/registry/manifests/index.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createHomePerception} from '../../examples/interactive-home/perception.js';

async function room(layout){
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const box=(size,pos)=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshBasicMaterial());
    mesh.position.set(...pos);scene.add(mesh);return mesh;
  };
  const floor=box([12,.2,12],[0,-.1,0]);
  let assetModule;
  if(layout==='cabinet'){
    installHeadlessAssetIO();
    const manifests=structuredClone(assetManifests);
    const bytes=await readFile(new URL('../../public/assets/cabinet.glb',import.meta.url));
    manifests.cabinet.source.url='data:model/gltf-binary;base64,'+bytes.toString('base64');
    assetModule=createAssetModule({manifests,manifestStore:null,libraryStore:null});
  }
  const host=await attachNativeScene({scene,camera,assetModule,renderer:{render(){},extensions:{has:()=>false}},
    autoStart:false,staticMeshes:[floor],environmentId:'perception-fixture'});
  const api=host.scene,actor='private-actor',id='p-'+crypto.randomUUID(),wallId=crypto.randomUUID();
  const wall=['blocked','behind-divider'].includes(layout) && api.native.bindComponent({id:wallId,object:box([3,3,.25],[0,1.5,layout==='behind-divider'?3.9:2.1]),
    semantic:{label:'Divider'},physics:{body:'fixed',colliders:'mesh-bounds'}});
  let on=true,fixture;
  if(layout==='parcel') fixture=api.native.bindComponent({id,object:box([.24,.24,.24],[0,.12,0]),
    physics:{body:'dynamic',mass:.3,carryable:true,colliders:'mesh-bounds'},semantic:{label:'Floor parcel'}});
  else if(!['missing','cabinet'].includes(layout)) fixture=api.native.bindComponent({id,object:layout==='low'?box([.95,.29,.3],[0,.145,0]):box([.4,1.6,.4],[layout==='right'?1.2:0,.8,layout==='distant'?-.3:layout.startsWith('behind')?4.5:1.5]),
    physics:{body:'fixed',colliders:'mesh-bounds'},semantic:{label:'Desk lamp',read:()=>({on,secret:'private-reader-data'})},
    actions:[{name:'turnOff',available:ctx=>ctx.actor===actor&&on,
      execute:()=>{on=false;return {done:true};},verify:()=>({verified:!on})}]});
  const added=await api.addModel({id:actor,asset:'builtin://agent',position:[0,0,3]});
  expect(added.status).toBe('succeeded');
  for(let i=0;i<60;i++)api.step();
  return {api,world:host.world,actor,id,wall,fixture,on:()=>on,disable:()=>{on=false;},close:()=>{host.close();scene.traverse(obj=>{obj.geometry?.dispose();obj.material?.dispose();});}};
}

test.each(['center','right','blocked','missing'])('real actor data + validated actions: %s',async layout=>{
  const f=await room(layout);
  try{
    const make=()=>createHomePerception({api:f.api,actor:f.actor,places:[{label:'Entry',position:[0,0,3]}]});
    const home=make(),other=make(); let view=home.observe();
    expect(JSON.stringify(view)).not.toContain(f.id);
    expect(JSON.stringify(view)).not.toContain(f.actor);
    expect(JSON.stringify(view)).not.toContain('private-reader-data');
    expect(view.objects.some(e=>e.label==='Desk lamp')).toBe(['center','right'].includes(layout));
    const guessed=await home.act({expectedRevision:view.revision,action:{id:f.id}});
    expect(guessed.status).toBe('rejected');
    if(layout==='missing') return;
    if(layout==='blocked'){
      expect(view.actions.map(a=>a.verb)).not.toContain('turnOff');
      f.wall.remove(); for(let i=0;i<5;i++) f.api.step();
      view=home.observe();
    }
    const first=view.actions.find(a=>a.verb==='turnOff');expect(first).toBeDefined();
    const foreign=other.observe();expect((await other.act({expectedRevision:foreign.revision,action:first})).status).toBe('rejected');
    const previous=view;view=home.observe();
    expect((await home.act({expectedRevision:previous.revision,action:first})).status).toBe('stale');
    const action=view.actions.find(a=>a.verb==='turnOff');
    if(layout==='right'){
      f.fixture.remove();
      expect((await home.act({expectedRevision:view.revision,action})).status).toBe('stale');
      expect(f.on()).toBe(true); return;
    }
    const result=await home.act({expectedRevision:view.revision,action});
    expect(result).toEqual({status:'applied'}); expect(f.on()).toBe(false);
    expect(home.observe().actions.map(a=>a.verb)).not.toContain('turnOff');
  }finally{f.close();}
},30000);

test('a visible project switch beyond local reach offers approach, not remote activation', async()=>{
  const f=await room('distant');
  try{
    const view=createHomePerception({api:f.api,actor:f.actor}).observe();
    expect(view.actions).toContainEqual(expect.objectContaining({verb:'approach',targetLabel:'Desk lamp'}));
    expect(view.actions.map(a=>a.verb)).not.toContain('turnOff');
  }finally{f.close();}
});

test('approaching a low project-action target retains the actual actor view',async()=>{
  const f=await room('low');
  try{
    const home=createHomePerception({api:f.api,actor:f.actor});
    let view=home.observe();
    const selected=view.actions.find(a=>a.verb==='approach');
    expect(selected).toBeDefined();
    expect(view.actions.map(a=>a.verb)).not.toContain('turnOff');
    let result;const p=home.act({expectedRevision:view.revision,action:selected}).then(r=>{result=r;});
    for(let i=0;i<1000&&!result;i++){f.api.step();if(i%12===0)await setImmediate();else await Promise.resolve();}
    await p;expect(result).toEqual({status:'applied'});
    view=home.observe();
    const selectedNext=view.actions.find(a=>a.verb==='turnOff');
    expect(selectedNext).toBeDefined();
    expect(await home.act({expectedRevision:view.revision,action:selectedNext})).toEqual({status:'applied'});
    expect(f.on()).toBe(false);
  }finally{f.close();}
},30000);

test('changed capability guard invalidates the grant even when the scene revision does not change', async()=>{
  const f=await room('center');
  try{
    const home=createHomePerception({api:f.api,actor:f.actor}),view=home.observe(),rev=f.api.getRevision();
    const action=view.actions.find(a=>a.verb==='turnOff');expect(action).toBeDefined();
    f.disable();expect(f.api.getRevision()).toBe(rev);
    expect(await home.act({action,expectedRevision:view.revision})).toMatchObject({status:'stale'});
  }finally{f.close();}
});

test('cabinet discovery keeps its explicit articulated part, not editor controls', async()=>{
  const f=await room('cabinet');
  try{
    const result=await f.api.addModel({id:'private-cabinet',asset:'builtin://cabinet',position:[0,0,-.3],level:'physical'});
    expect(result.status).toBe('succeeded');
    for(let i=0;i<30;i++)f.api.step();
    const home=createHomePerception({api:f.api,actor:f.actor}),view=home.observe();
    expect(view.actions).toContainEqual(expect.objectContaining({verb:'open',part:'door',targetLabel:'Cabinet'}));
    expect(view.actions.map(a=>a.verb)).not.toContain('setTransform');
    expect(JSON.stringify(view)).not.toContain('private-cabinet');
  }finally{f.close();}
});

test('selected public navigation traverses the solver; policy never sees coordinates', async()=>{
  const f=await room('missing');
  try{
    const home=createHomePerception({api:f.api,actor:f.actor,places:[{label:'West alcove',position:[-2,0,3]}]});
    const v=home.observe(),selected=v.actions.find(a=>a.verb==='navigate');
    expect(selected).not.toHaveProperty('position');
    let result;const p=home.act({expectedRevision:v.revision,action:selected}).then(r=>{result=r;});
    for(let i=0;i<1000&&!result;i++){f.api.step();if(i%12===0)await setImmediate();else await Promise.resolve();}
    await p;expect(result).toEqual({status:'applied'});
    const physical=f.api.inspectPhysics({id:f.actor});
    expect(physical.position[0]).toBeCloseTo(-2,0);
  }finally{f.close();}
},30000);
test.each(['behind','behind-divider'])('physical look turns the body, not the camera or sensor: %s',async layout=>{
  const f=await room(layout);
  try{
    const home=createHomePerception({...f,places:[{label:'Entry',position:[0,0,3]},{label:'Study',position:[4,0,0]}]});
    const pose=()=>f.api.inspectPhysics({id:f.actor}),start=pose().position;
    let view=home.observe();
    expect(view.exploration).toEqual({here:'Entry',heading:'N',headingsSeenHere:['N'],visitedPlaces:[{label:'Entry',headings:['N']}]});
    expect(view.objects.some(o=>o.label==='Desk lamp')).toBe(false);
    for(const heading of ['E','S']){
      const action=view.actions.find(a=>a.verb==='look'&&a.direction==='right');
      expect(await home.act({action,expectedRevision:view.revision})).toEqual({status:'applied'});
      f.api.step();view=home.observe();
      expect(view.exploration.heading).toBe(heading);
      expect(Math.hypot(...pose().position.map((v,i)=>v-start[i]))).toBeLessThan(.02);
    }
    expect(view.exploration.headingsSeenHere).toEqual(['N','E','S']);
    expect(view.objects.some(o=>o.label==='Desk lamp')).toBe(layout==='behind');
    expect(JSON.stringify(view)).not.toContain(f.id);
    expect(view.actions.some(a=>a.verb==='turnOff')).toBe(layout==='behind');
    if(layout==='behind'){
      const action=view.actions.find(a=>a.verb==='turnOff');
      expect(await home.act({action,expectedRevision:view.revision})).toEqual({status:'applied'});
      expect(f.on()).toBe(false);
    }
  }finally{f.close();}
},30000);

test('look preserves other movement leases and rejects replay after same-revision host rotation',async()=>{
  const f=await room('center');
  try{
    const home=createHomePerception(f),left=view=>view.actions.find(a=>a.direction==='left');
    let view=home.observe();const release=f.world.locomotion.reserveMovement(f.actor,{});
    expect(release).toBeTypeOf('function');
    try{expect(await home.act({action:left(view),expectedRevision:view.revision})).toEqual({status:'rejected',code:'HOME_MOVEMENT_BUSY'});}
    finally{release();}
    view=home.observe();const r=f.api.getRevision();
    f.world.physics.setCharacterYaw(f.actor,Math.PI/2);
    expect(f.api.getRevision()).toBe(r);
    expect(await home.act({action:left(view),expectedRevision:view.revision})).toEqual({status:'stale',code:'HOME_VIEW_STALE'});
    view=home.observe();expect(view.exploration.heading).toBe('W');
    expect(await home.act({action:left(view),expectedRevision:view.revision})).toEqual({status:'applied'});
    expect(home.observe().exploration.heading).toBe('S');
  }finally{f.close();}
});
test('approaching a low native carryable target preserves visibility and solver pickup',async()=>{
  const f=await room('parcel');
  try{
    const home=createHomePerception(f);
    const act=async(verb)=>{
      const view=home.observe(),action=view.actions.find(a=>a.verb===verb&&a.targetLabel==='Floor parcel');
      expect(action).toBeDefined();
      let result;const p=home.act({action,expectedRevision:view.revision}).then(r=>{result=r;});
      for(let i=0;i<1000&&!result;i++){f.api.step();if(i%12===0)await setImmediate();else await Promise.resolve();}
      await p;expect(result).toEqual({status:'applied'});
    };
    await act('approach');
    expect(home.observe().objects).toContainEqual(expect.objectContaining({label:'Floor parcel'}));
    await act('pickup');
    expect(f.world.interactions.heldByAgent(f.actor)).toBe(f.id);
  }finally{f.close();}
},30000);
