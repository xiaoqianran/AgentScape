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
