import * as THREE from 'three';
import { describe,it,expect,vi } from 'vitest';
import { createTileCutSelector,selectTileCut,tileScreenSpaceError,prioritizeTileNodes,planTileTransitions,applyReadyTileTransitions } from '../../modules/world/generated/VisualTileCut.js';
import { prepareVisualChunks } from '../../modules/world/generated/GeneratedVisualChunks.js';

const node=(id,x,half,error,children=[])=>({id,error,box:new THREE.Box3(new THREE.Vector3(x-half,-1,-1),new THREE.Vector3(x+half,1,1)),children});
function tree(){
  const a0=node('a0',-3,1,0),a1=node('a1',-1,1,0),b0=node('b0',1,1,0),b1=node('b1',3,1,0);
  const a=node('a',-2,2,4,[a0,a1]),b=node('b',2,2,4,[b0,b1]),root=node('root',0,4,12,[a,b]);
  return {root,a,b,a0,a1,b0,b1,leaves:[a0,a1,b0,b1]};
}
function assertCover(root,cut){
  const selected=new Set(cut);
  const walk=(n,covered=0)=>{
    const count=covered+Number(selected.has(n));
    if(n.children.length)for(const child of n.children)walk(child,count);
    else expect(count).toBe(1);
  };
  walk(root);
}
const view={position:new THREE.Vector3(0,0,5),maxTiles:4};
describe('progressive virtual geometry',()=>{
  it('uses view depth rather than radial distance, with native drawing-buffer resolution',()=>{
    const {root}=tree();
    root.box.set(new THREE.Vector3(60,-1,-101),new THREE.Vector3(62,1,-99));
    const camera=new THREE.PerspectiveCamera(90,2,.1,1000);camera.updateMatrixWorld();
    const error=tileScreenSpaceError(root,{position:camera.position,camera,viewportHeight:2160});
    expect(error).toBeCloseTo(12*1080/99);
    expect(error).toBeGreaterThan(12*1080/root.box.distanceToPoint(camera.position));
    expect(tileScreenSpaceError(root,{position:camera.position,camera,viewportHeight:1080})).toBeCloseTo(error/2);
    const f=new THREE.Frustum().setFromProjectionMatrix(camera.projectionMatrix);
    const off=node('off',0,1,0);off.box.translate(new THREE.Vector3(0,0,5));
    expect(prioritizeTileNodes([off,root],{position:camera.position,camera,frustum:f})[0]).toBe(root);
    const ortho=new THREE.OrthographicCamera(-10,10,10,-10,.1,1000);
    expect(tileScreenSpaceError(root,{position:camera.position,camera:ortho,viewportHeight:1080})).toBeCloseTo(648);
  });
  it('publishes sibling levels progressively, with complete coverage when one branch is blocked',()=>{
    const {root,a,b,a0,a1,b0,b1,leaves}=tree();
    let active=[root];
    let groups=planTileTransitions(root,active,leaves,view);
    expect(groups.map(g=>g.add.map(n=>n.id))).toEqual([['a','b']]);
    active=applyReadyTileTransitions(active,groups,{maxTiles:4,isReady:()=>true}).cut;
    assertCover(root,active);expect(active).toEqual([a,b]);
    groups=planTileTransitions(root,active,leaves,view);
    active=applyReadyTileTransitions(active,groups,{maxTiles:4,isReady:n=>n!==a1}).cut;
    assertCover(root,active);expect(new Set(active)).toEqual(new Set([a,b0,b1]));
    groups=planTileTransitions(root,active,leaves,view);
    active=applyReadyTileTransitions(active,groups,{maxTiles:4,isReady:()=>true}).cut;
    assertCover(root,active);expect(new Set(active)).toEqual(new Set(leaves));
    expect(planTileTransitions(root,active,leaves,view)).toEqual([]);
    active=applyReadyTileTransitions(active,planTileTransitions(root,active,[root],view),{maxTiles:4,isReady:()=>true}).cut;
    expect(active).toEqual([root]);
  });
  it('never spends slots from an uncommitted coarsening',()=>{
    const {root,a,b,a0,a1,b0,b1}=tree();
    const active=[a0,a1,b],target=[a,b0,b1],options={...view,maxTiles:3};
    const groups=planTileTransitions(root,active,target,options);
    expect(groups[0].add).toEqual([a]);
    const stalled=applyReadyTileTransitions(active,groups,{maxTiles:3,isReady:n=>n!==a});
    expect(stalled.cut).toEqual(active);expect(stalled.committed).toBe(0);assertCover(root,stalled.cut);
    const ready=applyReadyTileTransitions(active,groups,{maxTiles:3,isReady:()=>true});
    expect(new Set(ready.cut)).toEqual(new Set(target));assertCover(root,ready.cut);
  });
  it('reports a terminal geometric error rather than claiming zero error',()=>{
    const leaf=node('leaf',0,1,2);
    expect(tileScreenSpaceError(leaf,{position:new THREE.Vector3(0,0,5),viewportHeight:540})).toBe(270);
  });
  it('preserves coverage during an actual asynchronous failed branch, admits at most one first draw, then recovers',async()=>{
    const {root,leaves}=tree(),nodes=[];
    const flatten=n=>{nodes.push(n);n.children.forEach(flatten);};flatten(root);
    const tiles=nodes.map(n=>({id:n.id,source:{url:n.id,bytes:1},bounds:{min:n.box.min.toArray(),max:n.box.max.toArray()},matrix:new THREE.Matrix4().toArray()}));
    let fail=true;
    const requests=[],errors=vi.fn();
    const create=prepareVisualChunks({loadRadius:5000,retainRadius:5200,maxTiles:4,maxChunkBytes:2048,maxResidentBytes:16384,maxInputBytes:8,maxEncodedBytes:32,maxFirstDrawsPerFrame:1,
      tiles,hierarchy:root},'y-up',1,{
      download:async source=>{requests.push(source.url);if(source.url==='a1'&&fail)throw Error('blocked');return {source,data:new Uint8Array([1])};},
      decode:({source})=>{const n=nodes.find(n=>n.id===source.url),g=new THREE.PlaneGeometry(.2,.2);g.translate(n.box.getCenter(new THREE.Vector3()).x,0,0);return g;}
    });
    const scene=new THREE.Scene(),renderer={getDrawingBufferSize:v=>v.set(1920,1080)},stream=create(scene,errors,{renderer});
    const group=scene.children[0],camera=new THREE.PerspectiveCamera(65,16/9,.1,6000);
    const setPose=z=>{camera.position.set(0,0,z);camera.lookAt(0,0,0);camera.updateMatrixWorld();};
    const update=()=>stream.update(camera.position,{camera});
    const cycle=async(predicate)=>{
      for(let i=0;i<60;i++){
        const state=update();
        expect(state.presentation.lastFrame.admitted).toBeLessThanOrEqual(1);
        expect(state.reservedBytes).toBeLessThanOrEqual(state.maxBytes);
        const active=nodes.filter(n=>state.hierarchy.active.includes(n.id));
        if(active.length)assertCover(root,active);
        const shown=group.children.filter(m=>m.visible&&m.material.colorWrite).map(m=>m.name);
        expect(new Set(shown)).toEqual(new Set(state.hierarchy.active));
        const staged=group.children.filter(m=>m.visible&&!m.material.colorWrite);
        expect(staged.length).toBeLessThanOrEqual(1);
        staged.forEach(m=>m.onAfterRender(renderer));
        if(predicate(state))return state;
        await new Promise(r=>setTimeout(r,2));
      }
      throw Error('TRANSITION_TIMEOUT '+JSON.stringify(stream.status()));
    };
    try{
      setPose(4500);await cycle(s=>s.hierarchy.active.join()==='root'&&!s.hierarchy.qualityPending);
      setPose(7);
      const partial=await cycle(s=>s.failed.includes('a1')&&s.hierarchy.active.length===3&&s.pending===0);
      expect(new Set(partial.hierarchy.active)).toEqual(new Set(['a','b0','b1']));
      expect(partial.hierarchy.qualityPending).toBe(true);
      expect(partial.hierarchy.targetScreenSpaceError).toBe(4);
      expect(partial.hierarchy.visibleError).toBeGreaterThan(4);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(requests.indexOf('a')).toBeLessThan(requests.indexOf('a0'));
      setPose(4500);await cycle(s=>s.hierarchy.active.join()==='root'&&!s.hierarchy.qualityPending);
      fail=false;setPose(7);
      const complete=await cycle(s=>s.hierarchy.active.length===4&&!s.hierarchy.qualityPending);
      expect(new Set(complete.hierarchy.active)).toEqual(new Set(leaves.map(n=>n.id)));
      expect(complete.hierarchy.visibleError).toBe(0);
      expect(complete.hierarchy.publishedTransitions).toBeGreaterThanOrEqual(5);
    }finally{stream.dispose();}
    expect(stream.status()).toMatchObject({resident:0,reservedBytes:0});
  });
  it('rejects decoded geometry outside its declared tile bounds',async()=>{
    const {root}=tree(),single={...root,error:0,children:[]};
    const create=prepareVisualChunks({loadRadius:100,tiles:[{id:'root',source:'root',bounds:{min:[-1,-1,-1],max:[1,1,1]},matrix:new THREE.Matrix4().toArray()}],hierarchy:single},
      'y-up',1,{download:async()=>({data:new Uint8Array([1])}),decode:()=>new THREE.PlaneGeometry().translate(5,0,0)});
    const errors=vi.fn(),stream=create(new THREE.Scene(),errors);
    try{stream.update(new THREE.Vector3());await vi.waitFor(()=>expect(stream.status().failed).toEqual(['root']));
      expect(errors.mock.calls[0][1].message).toBe('TILESET_CONTENT_OUTSIDE_BOUNDS');
      expect(stream.status().hierarchy.published).toBe(false);
    }finally{stream.dispose();}
  });
});

it('matches the original greedy cut across budgets, equal scores and previous cuts',()=>{
  const build=(id,depth,x,half)=>node(id,x,half,depth?depth*3:0,depth?[
    build(id+'a',depth-1,x-half/2,half/2),build(id+'b',depth-1,x+half/2,half/2)
  ]:[]);
  const root=build('r',6,0,32);
  const reference=(options)=>{
    const cut=new Set([root]);
    while(true){
      let best=null,score=0;
      for(const n of cut){
        if(!n.children.length||cut.size-1+n.children.length>options.maxTiles)continue;
        const value=tileScreenSpaceError(n,options);
        const threshold=options.previous.has(n)?options.targetError*1.15:options.targetError*.85;
        if(value>threshold&&value>score){best=n;score=value;}
      }
      if(!best)break;
      cut.delete(best);best.children.forEach(child=>cut.add(child));
    }
    return prioritizeTileNodes([...cut],options);
  };
  let previous=new Set();
  for(const maxTiles of [1,2,5,17,32,64,12,3]){
    const options={...view,maxTiles,viewportHeight:1080,targetError:4,previous};
    const actual=selectTileCut(root,options);
    expect(actual).toEqual(reference(options));
    assertCover(root,actual);
    expect(actual.length).toBeLessThanOrEqual(maxTiles);
    previous=new Set(actual);
  }
});
it('rejects stale transition groups without publishing overlapping coverage',()=>{
  const {root,a,b,a0,a1}=tree();
  const stale=planTileTransitions(root,[root],[a,b],view);
  const active=[a0,a1,b];
  const result=applyReadyTileTransitions(active,stale,{maxTiles:4,isReady:()=>true});
  expect(result).toEqual({cut:active,committed:0});
  assertCover(root,result.cut);
});

it('reuses identical hierarchical selections without skipping changed camera or committed cut',()=>{
  const {root}=tree(),selector=createTileCutSelector(root);
  const camera=new THREE.PerspectiveCamera(60,1,.1,1000);
  camera.position.set(0,0,10);camera.updateMatrixWorld(true);
  const options={position:camera.position,camera,viewportHeight:1080,targetError:4,maxTiles:4,previous:new Set()};
  const expected=selector.select(options);
  for(let i=0;i<100;i++)expect(selector.select(options)).toEqual(expected);
  expect(selector.diagnostics()).toEqual({selections:1,reused:100});
  camera.position.z=20;camera.updateMatrixWorld(true);
  expect(selector.select(options)).toEqual(selectTileCut(root,options));
  options.previous=new Set(expected);
  expect(selector.select(options)).toEqual(selectTileCut(root,options));
  expect(selector.diagnostics()).toEqual({selections:3,reused:100});
});
