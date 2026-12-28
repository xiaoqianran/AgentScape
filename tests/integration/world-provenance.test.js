import {it,expect} from 'vitest';
import {AgentScape,mountSceneSurfaceAcoustics,mountSceneProvenance} from '../../sdk/engine/src/index.ts';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';

const box=(type,size,center=[0,0,0])=>({
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:type,type,body:'fixed',
  components:[{id:'Body',shape:'box',position:center,size,color:'#666666',collision:true}],motions:[]
});
const plate=box('receiver',[.6,.1,.6],[0,.05,0]);
const pose=position=>({position,quaternion:[0,0,0,1],scale:1});
const add=async(scene,id,asset,position)=>expect((await scene.addModel({id,asset,position})).status).toBe('succeeded');
const step=(scene,n)=>{for(let i=0;i<n;i++)scene.step();};
const surface=id=>({id,exposure:{type:'vertical-probe',localPosition:[0,.1,0]}});
it('records real geometry and moisture evidence for short, long and late cover without inventing awareness or unique causes',async()=>{
  installHeadlessAssetIO();
  const scene=await AgentScape.open({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Shelter evidence',environment:{type:'builtin',id:'monument-hall'},objects:[]}});
  let monitor,moisture;
  try{
    monitor=mountSceneProvenance(scene,{limit:512});
    expect(()=>mountSceneProvenance(scene)).toThrow('WORLD_PROVENANCE_ALREADY_MOUNTED');
    for(const [id,x] of [['open',-6],['long',-2],['long_box',-1],['short',3],['short_box',4]])
      await add(scene,id,plate,[x,0,4]);
    await add(scene,'long_roof',box('long_roof',[2.8,.2,1]),[-1.5,2,4]);
    await add(scene,'short_roof',box('short_roof',[.8,.2,1]),[3,2,4]);
    moisture=mountSceneSurfaceAcoustics(scene,{surfaces:['open','long','long_box','short','short_box'].map(surface)});
    await scene.keyframes({operation:'replace',tracks:[{id:'weather',kind:'environment',keyframes:[{tick:0,value:{daylight:1,weather:'rain',humidity:1,precipitation:1}}]}]});
    step(scene,601);
    const wet=id=>moisture.read().surfaces.find(r=>r.id===id).wetness;
    expect(wet('open')).toBeCloseTo(1-Math.exp(-601/1200),9);
    expect(wet('short_box')).toBe(wet('open'));
    for(const id of ['long','long_box','short'])expect(wet(id)).toBe(0);
    const explanation=monitor.explain({subject:'short'}),exposures=explanation.entries.filter(e=>e.kind==='surface.exposure');
    expect(exposures.at(-1).evidence.last).toMatchObject({kind:'vertical-probe',exposed:false,hit:{id:'short_roof'}});
    expect(exposures.at(-1).evidence.last.hit.provenance).toBeTruthy();
    const updated=explanation.entries.filter(e=>e.kind==='surface.moisture').at(-1);
    expect(updated.evidence).toMatchObject({formula:'surface-conditions-v1',after:0,endTick:601});
    expect(updated.parents).toContainEqual({epoch:exposures.at(-1).epoch,seq:exposures.at(-1).seq});
    expect(monitor.explain({subject:'short_box'}).entries.filter(e=>e.kind==='surface.exposure').at(-1).evidence.last).toMatchObject({exposed:true,hit:null});
    const revision=scene.getRevision();
    monitor.explain({subject:'short'});expect(scene.getRevision()).toBe(revision);
    await scene.setTransform({id:'short_roof',transform:pose([-6,2,4])});
    step(scene,1);
    expect(wet('open')).toBeCloseTo(1-Math.exp(-601/1200),9);
    expect(monitor.explain({subject:'open'}).entries.filter(e=>e.kind==='surface.exposure').at(-1).evidence.last.hit.id).toBe('short_roof');
    const edits=()=>monitor.explain({subject:'short_roof'}).entries.filter(e=>e.kind==='scene.edit-committed'&&e.evidence.operation==='setTransform');
    expect(edits()).toHaveLength(1);
    const movedRevision=scene.getRevision();
    await scene.setTransform({id:'short_roof',transform:pose([-6,2,4])});
    expect(scene.getRevision()).toBe(movedRevision);expect(edits()).toHaveLength(1);
  }finally{moisture?.dispose();monitor?.dispose();scene.close();}
},60000);
