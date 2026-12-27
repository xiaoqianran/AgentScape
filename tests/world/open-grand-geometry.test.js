import {expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createGrandPianoGeometry} from '../../modules/rendering/geometry/GrandPiano.js';
it('loads only the original focused detail, preserves key identities and restores the proxy on exit',async()=>{
  const fetch=vi.fn(async()=>new Response(readFileSync('modules/rendering/geometry/open-grand/grand.bin')));
  vi.stubGlobal('fetch',fetch);
  const piano=createGrandPianoGeometry(THREE,{id:'fixture'});
  const original=[...piano.keys.values()].map(k=>k.tip.getWorldPosition(new THREE.Vector3()).toArray());
  try{
    expect(fetch).not.toHaveBeenCalled();
    await piano.setDetail(true);
    const group=piano.object.getObjectByName('open-grand:original-detail');
    expect(group).toBeTruthy();expect(group.getObjectByName('open-grand:strings').count).toBe(243);
    expect([...piano.keys.values()].every(k=>k.pivot.children.filter(o=>o.isMesh&&o.visible).length===1)).toBe(true);
    expect([...piano.keys.values()].map(k=>k.tip.getWorldPosition(new THREE.Vector3()).toArray())).toEqual(original);
    let triangles=0;group.traverse(o=>{if(o.isMesh)triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3*(o.isInstancedMesh?o.count:1);});
    expect(triangles).toBeGreaterThan(400000);expect(triangles).toBeLessThan(1000000);
    console.log('Focused original detail triangles:',triangles);
    await piano.setDetail(false);
    expect(piano.object.getObjectByName('open-grand:original-detail')).toBeUndefined();
    expect([...piano.keys.values()].every(k=>k.pivot.children.filter(o=>o.isMesh&&o.visible).length===1)).toBe(true);
  }finally{piano.disposeGeometry();vi.unstubAllGlobals();}
},20000);

it('aborts a pending high-detail request at departure with the physical proxy still installed',async()=>{
  let signal;
  const fetch=vi.fn(async(_url,options)=>new Promise((_resolve,reject)=>{
    signal=options.signal;
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  }));
  vi.stubGlobal('fetch',fetch);
  const piano=createGrandPianoGeometry(THREE,{id:'departure'});
  try{
    const loading=piano.setDetail(true);
    await vi.waitFor(()=>expect(fetch).toHaveBeenCalled());
    await piano.setDetail(false);
    await loading;
    expect(signal.aborted).toBe(true);
    expect(piano.object.getObjectByName('open-grand:original-detail')).toBeUndefined();
    expect([...piano.keys.values()].every(k=>k.pivot.children.filter(o=>o.isMesh&&o.visible).length===1)).toBe(true);
  }finally{piano.disposeGeometry();vi.unstubAllGlobals();}
});
