import { Scene, PlaneGeometry, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { prepareVisualChunks } from '../../modules/world/generated/GeneratedVisualChunks.js';

it('shows exactly one detail level while the next level is being decoded', async () => {
  const requests = [];
  const create = prepareVisualChunks({ loadRadius: 20, tiles: [{ id: 'ridge', source: 'high',
    bounds: { min: [0,0,0], max: [1,1,1] }, lods: [{ distance: 10, source: 'low' }] }] }, 'y-up', 1,
    {download:async source=>({source,data:new Uint8Array([1])}),decode:({source})=>new Promise(resolve=>requests.push({source,resolve}))});
  const scene = new Scene();
  const stream = create(scene, vi.fn());
  const group = scene.children[0];
  const near = new Vector3();
  const far = new Vector3(13,0,0);
  async function complete(index) {
    await vi.waitFor(()=>expect(requests).toHaveLength(index+1));
    requests[index].resolve(new PlaneGeometry());
    await vi.waitFor(()=>expect(stream.status().pending).toBe(0));
  }
  stream.update(near);
  await complete(0);
  const original = group.children[0];
  for(const x of [11.1,10.9,11.2])stream.update(new Vector3(x,0,0));
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(requests.map(request=>request.source)).toEqual(['high']);
  stream.update(far);
  expect(original.visible).toBe(true);
  await complete(1);
  expect(group.children.filter(mesh => mesh.visible)).toEqual([original]);
  stream.update(far);
  expect(group.children).toHaveLength(1);
  expect(group.children[0]).not.toBe(original);
  expect(group.children[0].visible).toBe(true);
  expect(requests.map(x => x.source)).toEqual(['high','low']);
  stream.dispose();
});

it('budgets the first draw, preserves a drawn LOD until replacement and ignores other renderers',async()=>{
  const {PerspectiveCamera}=await import('three');
  const renderer={},otherRenderer={},errors=vi.fn();
  const tile=(id,x)=>({id,source:{url:id,bytes:1},bounds:{min:[x-.5,-.5,-.5],max:[x+.5,.5,.5]}});
  const create=prepareVisualChunks({loadRadius:30,retainRadius:35,maxFirstDrawsPerFrame:1,maxFirstDrawBytesPerFrame:1,maxInputBytes:16,
    maxEncodedBytes:32,maxChunkBytes:1024,maxResidentBytes:8192,maxTiles:4,tiles:[
      {...tile('a',0),lods:[{distance:8,source:{url:'low',bytes:1}}]},tile('b',2),tile('c',-2)
    ]},'y-up',1,{download:async source=>({source,data:new Uint8Array([1])}),decode:({source})=>{
      const g=new PlaneGeometry(1,1);g.translate(source.url==='b'?2:source.url==='c'?-2:0,0,0);return g;
    }});
  const scene=new Scene(),stream=create(scene,errors,{renderer}),group=scene.children[0];
  const camera=new PerspectiveCamera(70,1,.1,100);camera.position.set(0,0,4);camera.lookAt(0,0,0);
  const update=()=>stream.update(camera.position,{camera});
  const visible=()=>group.children.filter(m=>m.visible);
  try{
    update();
    await vi.waitFor(()=>expect(stream.status().resident).toBe(3));
    expect(visible()).toHaveLength(0);
    const first=update();
    expect(first.presentation.lastFrame).toMatchObject({admitted:1,oversize:true});
    expect(visible()).toHaveLength(1);
    const initial=visible()[0];initial.onAfterRender(otherRenderer);expect(stream.status().presentation.firstDraws).toBe(0);
    initial.onAfterRender(renderer);
    for(let i=0;i<2;i++){
      const state=update();expect(state.presentation.lastFrame.admitted).toBe(1);
      for(const mesh of visible())mesh.onAfterRender(renderer);
    }
    expect(stream.status().presentation).toMatchObject({firstDraws:3,awaitingFirstDraw:0,peakFirstDraws:1,oversizeFrames:3});
    expect(visible()).toHaveLength(3);
    const high=group.getObjectByName('a'),release=vi.spyOn(high.geometry,'dispose');
    camera.position.z=12;camera.lookAt(0,0,0);update();
    await vi.waitFor(()=>expect(stream.status().pending).toBe(0));
    expect(high.visible).toBe(true);
    update();
    const low=group.children.find(mesh=>mesh.name==='a'&&mesh!==high);
    expect(low.visible).toBe(true);expect(low.material.colorWrite).toBe(false);
    expect(high.visible).toBe(true);expect(high.material.colorWrite).toBe(true);expect(release).not.toHaveBeenCalled();
    low.onAfterRender(otherRenderer);update();expect(release).not.toHaveBeenCalled();
    low.onAfterRender(renderer);update();expect(release).toHaveBeenCalledTimes(1);
    expect(group.children.filter(mesh=>mesh.name==='a')).toEqual([low]);expect(low.material.colorWrite).toBe(true);
    camera.position.z=100;update();expect(stream.status().resident).toBe(0);
    expect(errors).not.toHaveBeenCalled();
  }finally{stream.dispose();}
});

it('admits only published meshlets on idle upload frames and releases them on LOD eviction',async()=>{
  const THREE=await import('three');
  const renderer={coordinateSystem:THREE.WebGPUCoordinateSystem,compute:vi.fn(),backend:{isWebGPUBackend:true,device:{limits:{
    maxStorageBufferBindingSize:128*1024*1024,maxBufferSize:256*1024*1024,maxComputeWorkgroupsPerDimension:65535,
    maxComputeInvocationsPerWorkgroup:256,maxComputeWorkgroupSizeX:256,maxStorageBuffersPerShaderStage:8
  }}}};
  const create=prepareVisualChunks({loadRadius:40,retainRadius:45,maxInputBytes:16,maxEncodedBytes:32,maxChunkBytes:256*1024,
    maxResidentBytes:1024*1024,maxTiles:2,maxFirstDrawsPerFrame:1,gpuMeshletBytes:1024*1024,
    tiles:[{id:'ridge',source:{url:'high',bytes:1},bounds:{min:[-1,-1,-1],max:[1,1,1]},lods:[{distance:8,source:{url:'low',bytes:1}}]}]},
    'y-up',1,{download:async source=>({source,data:new Uint8Array([1])}),decode:()=>new PlaneGeometry(2,2,32,32)});
  const scene=new Scene(),stream=create(scene,vi.fn(),{renderer}),group=scene.children[0];
  const camera=new THREE.PerspectiveCamera(60,1,.1,100);
  const move=z=>{camera.position.set(0,0,z);camera.lookAt(0,0,0);camera.updateMatrixWorld();};
  const update=()=>stream.update(camera.position,{camera});
  try{
    move(4);update();await vi.waitFor(()=>expect(stream.status().resident).toBe(1));update();
    const first=group.children[0],source=first.geometry;
    expect(stream.status().meshlets.batches).toBe(0);
    stream.render(camera,()=>expect(first.geometry).toBe(source));
    first.onAfterRender(renderer);update();
    expect(stream.status().meshlets.batches).toBe(1);
    let clone;stream.render(camera,()=>{clone=first.geometry;expect(clone).not.toBe(source);});
    expect(first.geometry).toBe(source);expect(stream.status().meshlets.extraBytes).toBeGreaterThan(0);
    const released=vi.spyOn(clone,'dispose');
    move(15);update();await vi.waitFor(()=>expect(stream.status().resident).toBe(2));update();
    const next=group.children.find(m=>m!==first);
    expect(next.material.colorWrite).toBe(false);expect(stream.status().meshlets.batches).toBe(1);
    const originalNext=next.geometry;stream.render(camera,()=>expect(next.geometry).toBe(originalNext));
    next.onAfterRender(renderer);update();
    expect(released).toHaveBeenCalledOnce();expect(group.children).toEqual([next]);
    expect(stream.status().meshlets).toMatchObject({batches:1,admissions:2});
    stream.dispose();expect(stream.status()).toMatchObject({reservedBytes:0,meshlets:{batches:0,extraBytes:0,totalReservedBytes:0}});
  }finally{stream.dispose();}
});

it('prunes distant flat-manifest pages and releases geometry after a camera jump',async()=>{
  const tiles=Array.from({length:1024},(_,i)=>({id:'tile'+i,source:'mesh'+i,
    bounds:{min:[10*i,0,0],max:[10*i+1,1,1]}}));
  const released=vi.fn();
  const create=prepareVisualChunks({tiles,loadRadius:2},'y-up',1,{
    download:async source=>({source,data:new Uint8Array(1)}),
    decode:async()=>{const geometry=new PlaneGeometry();geometry.addEventListener('dispose',released);return geometry;}
  });
  const scene=new Scene(),stream=create(scene,vi.fn());
  try{
    for(const i of [0,1023]){
      const status=stream.update(new Vector3(10*i,0,0));
      expect(status.testedTiles).toBeLessThanOrEqual(16);
      await vi.waitFor(()=>expect(scene.children[0].children.map(m=>m.name)).toEqual(['tile'+i]));
    }
    expect(released).toHaveBeenCalledTimes(1);
  }finally{stream.dispose();}
  expect(released).toHaveBeenCalledTimes(2);
});
it('retries a published meshlet only after eviction frees its byte budget',async()=>{
  const THREE=await import('three');
  const renderer={coordinateSystem:THREE.WebGPUCoordinateSystem,compute:vi.fn(),backend:{isWebGPUBackend:true,device:{limits:{
    maxStorageBufferBindingSize:128*1024*1024,maxBufferSize:256*1024*1024,maxComputeWorkgroupsPerDimension:65535,
    maxComputeInvocationsPerWorkgroup:256,maxComputeWorkgroupSizeX:256,maxStorageBuffersPerShaderStage:8
  }}}};
  const tile=(id,x)=>({id,source:{url:id,bytes:1},bounds:{min:[x-1,-1,-1],max:[x+1,1,1]}});
  const create=prepareVisualChunks({loadRadius:6,retainRadius:7,maxInputBytes:16,maxEncodedBytes:32,maxChunkBytes:256*1024,
    maxResidentBytes:1024*1024,maxTiles:2,maxFirstDrawsPerFrame:2,gpuMeshletBytes:128*1024,
    tiles:[tile('a',0),tile('b',5)]},'y-up',1,{
    download:async source=>({source,data:new Uint8Array([1])}),
    decode:({source})=>{const g=new PlaneGeometry(2,2,32,32);g.translate(source.url==='b'?5:0,0,0);return g;}
  });
  const scene=new Scene(),errors=vi.fn(),stream=create(scene,errors,{renderer}),group=scene.children[0];
  const camera=new THREE.PerspectiveCamera(90,1,.1,100);
  const move=(x,target)=>{camera.position.set(x,0,4);camera.lookAt(target,0,0);camera.coordinateSystem=renderer.coordinateSystem;camera.updateProjectionMatrix();camera.updateMatrixWorld(true);};
  const update=()=>stream.update(camera.position,{camera});
  try{
    move(2.5,2.5);update();
    await vi.waitFor(()=>expect(stream.status().resident).toBe(2));
    update();for(const mesh of group.children.filter(mesh=>mesh.visible))mesh.onAfterRender(renderer);
    update();update();
    expect(stream.status().meshlets.batches).toBe(1);
    const before=stream.status().meshlets;
    expect(before.admissions).toBe(1);
    expect(before.skippedBudget).toBeGreaterThan(0);
    for(let i=0;i<5;i++)update();
    expect(stream.status().meshlets.skippedBudget).toBe(before.skippedBudget);
    move(10,5);update();update();
    expect(group.children.map(mesh=>mesh.name)).toEqual(['b']);
    expect(stream.status().meshlets).toMatchObject({batches:1,admissions:2});
    expect(errors).not.toHaveBeenCalled();
  }finally{stream.dispose();}
});
it('reserves the original geometry ceiling before allocating optional meshlet capacity',async()=>{
  const THREE=await import('three');
  const renderer={coordinateSystem:THREE.WebGPUCoordinateSystem,compute:vi.fn(),backend:{isWebGPUBackend:true,device:{limits:{
    maxStorageBufferBindingSize:128*1024*1024,maxBufferSize:256*1024*1024,maxComputeWorkgroupsPerDimension:65535,
    maxComputeInvocationsPerWorkgroup:256,maxComputeWorkgroupSizeX:256,maxStorageBuffersPerShaderStage:8
  }}}};
  const geometryLimit=1024*1024,combined=geometryLimit+4096;
  const spec={loadRadius:30,maxInputBytes:16,maxEncodedBytes:32,maxChunkBytes:256*1024,maxResidentBytes:geometryLimit,maxTiles:2,
    gpuMeshletBytes:256*1024,maxVisualBytes:combined,tiles:[{id:'a',source:{url:'a',bytes:1},bounds:{min:[-1,-1,-1],max:[1,1,1]}}]};
  const loader={download:async source=>({source,data:new Uint8Array([1])}),decode:()=>new PlaneGeometry(2,2,32,32)};
  expect(()=>prepareVisualChunks({...spec,maxVisualBytes:geometryLimit-1},'y-up',1,loader)).toThrow('combined visual budget');
  const scene=new Scene(),stream=prepareVisualChunks(spec,'y-up',1,loader)(scene,vi.fn(),{renderer});
  const camera=new THREE.PerspectiveCamera(60,1,.1,100);camera.position.z=4;camera.lookAt(0,0,0);
  camera.coordinateSystem=renderer.coordinateSystem;camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
  const update=()=>stream.update(camera.position,{camera});
  try{
    update();await vi.waitFor(()=>expect(stream.status().resident).toBe(1));update();
    const mesh=scene.children[0].children[0];mesh.onAfterRender(renderer);update();
    const status=stream.status();
    expect(mesh.visible).toBe(true);
    expect(status.residencyBudget).toMatchObject({maxBytes:combined,geometryLimit,meshletLimit:4096,meshletBytes:0});
    expect(status.residencyBudget.totalBytes).toBeGreaterThan(0);
    expect(status.residencyBudget.totalBytes).toBeLessThanOrEqual(combined);
    expect(status.meshlets.batches).toBe(0);
  }finally{stream.dispose();}
  expect(stream.status().residencyBudget.totalBytes).toBe(0);
});
