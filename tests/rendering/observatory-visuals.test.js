import * as THREE from 'three';
import {describe,expect,it,vi} from 'vitest';
import {createObservatoryVisuals,observatoryRegionsAt,OBSERVATORY_VISUAL_HOLDOUT} from '../../examples/mountain-observatory/visuals.js';

function controlledAssets({parent,regions}){
  const root=new THREE.Group();parent.add(root);
  let listed=[],retained=[],allow=false,closed=false;
  const resident=new Map();
  return {
    root,
    allow:()=>{allow=true;},
    update(ids,retainedIds){
      listed=[...ids];retained=[...retainedIds];
      for(const [id,node] of resident)if(!ids.includes(id)&&!retainedIds.includes(id)){
        root.remove(node);resident.delete(id);
      }
      if(allow)for(const id of ids)if(!resident.has(id)){
        const node=new THREE.Group();node.name=id;root.add(node);resident.set(id,node);
      }
    },
    status:()=>({residentIds:[...resident.keys()],ready:!closed&&listed.every(id=>resident.has(id)),
      pendingIds:closed?[]:listed.filter(id=>!resident.has(id)),failed:[],asset:{
        keys:regions.filter(r=>resident.has(r.id)).flatMap(r=>r.assets.map(a=>a.asset))
      },retained:[...retained]}),
    async close(){closed=true;resident.clear();root.removeFromParent();root.clear();}
  };
}
function rig(){
  const scene=new THREE.Scene();
  const deck=new THREE.Mesh(new THREE.BoxGeometry(24,.2,2.8),new THREE.MeshStandardMaterial());
  scene.add(deck);
  const geometryDispose=vi.spyOn(deck.geometry,'dispose'),materialDispose=vi.spyOn(deck.material,'dispose');
  let assets;
  const visual=createObservatoryVisuals({scene,createAssets:options=>(assets=controlledAssets(options))});
  return {scene,deck,geometryDispose,materialDispose,assets,visual};
}
describe('mountain observatory visual assembly',()=>{
  it('uses frozen 3-region crossings and covers all forest cells in off-axis holdout views',async()=>{
    const {visual,assets}=rig();assets.allow();
    try{
      expect(observatoryRegionsAt(-20)).toEqual(['west']);
      expect(observatoryRegionsAt(54)).toEqual(['east']);
      for(const probe of OBSERVATORY_VISUAL_HOLDOUT){
        const s=await visual.settle(probe.eye);
        expect(s.selection).toEqual(probe.regions);
        expect(s.regions.residentIds).toEqual(probe.regions);
        expect(s.forest.covered).toBe(64);
        expect(s.forest.totalTrees).toBe(1024);
        expect(s.forest.parents).toBeGreaterThan(0);
        expect(s.forest.near).toBeLessThanOrEqual(18);
        expect(s.forest.nearIds).toHaveLength(s.forest.near);
      }
    }finally{await visual.close();}
  });
  it('retains outgoing until desired is attached and never disposes the physical deck',async()=>{
    const {scene,deck,geometryDispose,materialDispose,assets,visual}=rig();assets.allow();
    // Start with a clean west region.
    const west=await visual.settle([-20,0,0]);
    expect(west.regions.asset.keys).toEqual(['cheese','cabinet']);
    // The first jump update retains the west objects until the incoming
    // ready attachment is observed on the next update.
    const crossing=visual.update([54,0,0]);
    expect(crossing.retained).toEqual(['west']);
    expect(crossing.regions.residentIds).toEqual(['west','east']);
    expect(crossing.regions.asset.keys).toEqual(['cheese','cabinet','robot','cabinet']);
    const east=await visual.settle([54,0,0]);
    expect(east.retained).toEqual([]);
    expect(east.regions.asset.keys).toEqual(['robot','cabinet']);
    const closing=visual.close();
    expect(visual.close()).toBe(closing);
    const closed=await closing;
    expect(closed.forest).toMatchObject({covered:0,near:0,far:0,parents:0});
    expect(closed.regions.residentIds).toEqual([]);
    expect(scene.children).toEqual([deck]);
    expect(geometryDispose).not.toHaveBeenCalled();
    expect(materialDispose).not.toHaveBeenCalled();
    deck.geometry.dispose();deck.material.dispose();
  });
  it('bounds waits and aborts a settling view while GLBs are absent',async()=>{
    const {visual}=rig();
    await expect(visual.settle([-20,0,0],{timeoutMs:2})).rejects.toMatchObject({code:'OBSERVATORY_VISUALS_SETTLE_TIMEOUT'});
    const controller=new AbortController();controller.abort();
    await expect(visual.settle([54,0,0],{signal:controller.signal})).rejects.toMatchObject({name:'AbortError'});
    const pending=visual.settle([0,0,0]);
    await visual.close();
    await expect(pending).rejects.toMatchObject({code:'OBSERVATORY_VISUALS_CLOSED'});
  });
});
