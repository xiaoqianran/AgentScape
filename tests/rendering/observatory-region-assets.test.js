import { describe, expect, it, vi } from 'vitest';
import { Box3, BoxGeometry, Group, Mesh, MeshBasicMaterial, Texture, Vector3 } from 'three';
import { AssetLoader } from '../../modules/asset/loading/AssetLoader.js';
import { RELEASE_RESOURCE } from '../../modules/rendering/disposeObject3D.js';
import { createRegionAssets } from '../../examples/mountain-observatory/region-assets.js';

const asset=(id,key,x=0)=>({id,asset:key,position:[x,1,2],size:2});
const layout=[
  {id:'west',assets:[asset('west.cheese','cheese',-20),asset('west.cabinet','cabinet',-22)]},
  {id:'bridge',assets:[asset('bridge.cabinet','cabinet')]},
  {id:'east',assets:[asset('east.robot','robot',20),asset('east.cabinet','cabinet',22)]}
];
const flush=async()=>{for(let i=0;i<16;i++)await Promise.resolve();};
function mockProductionLoader(){
  const records=new Map();
  const loader=new AssetLoader({
    registry:{has:()=>true,getManifest:id=>({id,source:{kind:'glb',url:'/fake/'+id}})},
    gltfLoader:{async loadScene(url){
      const root=new Group(),geometry=new BoxGeometry(),texture=new Texture();
      const material=new MeshBasicMaterial({map:texture});
      root.add(new Mesh(geometry,material));
      const geometryDispose=vi.fn(),textureDispose=vi.fn();
      geometry.addEventListener('dispose',geometryDispose);texture.addEventListener('dispose',textureDispose);
      const record={geometryDispose,textureDispose};
      records.set(url.split('/').at(-1),[...(records.get(url.split('/').at(-1))??[]),record]);
      return root;
    }},
    headless:false
  });
  return {loader,records};
}

describe('observatory regional visual assets',()=>{
  it('loads only selected regions, retains the outgoing view and shares a template across handoffs',async()=>{
    const {loader,records}=mockProductionLoader(),parent=new Group(),nonVisual=new Group();
    parent.add(nonVisual);
    const api=createRegionAssets({parent,regions:layout,assetLoader:loader});
    try{
      expect(loader.stats().resources).toBe(0);
      api.update(['west']);
      await flush();
      expect(api.status().residentIds).toEqual(['west']);
      expect(api.status().asset.references).toBe(2);
      expect(records.has('robot')).toBe(false);
      const cheese=api.root.getObjectByName('west.cheese'),bounds=new Box3().setFromObject(cheese);
      expect(cheese.userData.visualAssetId).toBe('west.cheese');
      expect(bounds.min.y).toBe(1);
      expect(bounds.getSize(new Vector3()).toArray()).toEqual([2,2,2]);
      api.update(['bridge'],['west']);
      await flush();
      expect(api.status().ready).toBe(true);
      expect(api.status().residentIds).toEqual(['west','bridge']);
      expect(api.status().residentSources).toEqual({cabinet:2,cheese:1});
      expect(api.status().residentVisualIds).toEqual(['bridge.cabinet','west.cabinet','west.cheese']);
      expect(Object.keys(api.status().residentSources)).toHaveLength(api.status().asset.resources);
      expect(api.status().asset.references).toBe(3);
      expect(records.get('cabinet')).toHaveLength(1);
      expect(records.get('cabinet')[0].textureDispose).not.toHaveBeenCalled();
      api.update(['bridge']);
      expect(api.root.getObjectByName('west.cheese')).toBeUndefined();
      expect(records.get('cheese')[0].textureDispose).toHaveBeenCalledTimes(1);
      api.update(['east'],['bridge']);
      await flush();
      api.update(['east']);
      expect(records.get('cabinet')).toHaveLength(1);
      expect(records.get('cabinet')[0].textureDispose).not.toHaveBeenCalled();
      expect(api.status().residentIds).toEqual(['east']);
      expect(api.status().residentSources).toEqual({cabinet:1,robot:1});
      expect(api.status().residentVisualIds).toEqual(['east.cabinet','east.robot']);
      expect(api.status().asset).toMatchObject({resources:2,references:2});
      // A direct close with east still resident must release its exclusive robot.
      // The deterministic loader supplies actual Three geometry and texture
      // resources; disposal events below come from the production AssetLoader.
      expect(records.get('robot')).toHaveLength(1);
      expect(records.get('robot')[0].geometryDispose).not.toHaveBeenCalled();
      expect(records.get('robot')[0].textureDispose).not.toHaveBeenCalled();
    }finally{await api.close();}
    expect(parent.children).toEqual([nonVisual]);
    expect(api.status().residentSources).toEqual({});
    expect(api.status().residentVisualIds).toEqual([]);
    expect(records.get('cabinet')[0].geometryDispose).toHaveBeenCalledTimes(1);
    expect(records.get('cabinet')[0].textureDispose).toHaveBeenCalledTimes(1);
    expect(records.get('robot')[0].geometryDispose).toHaveBeenCalledTimes(1);
    expect(records.get('robot')[0].textureDispose).toHaveBeenCalledTimes(1);
    expect(api.status().asset).toMatchObject({resources:0,references:0,estimatedResidentBytes:0});
  });
  it('close drains late results from a loader that ignores abort and waits the renderer fence',async()=>{
    const parent=new Group(),dispose=vi.fn();
    let resolve;
    const promise=new Promise(r=>{resolve=r;});
    const gl={finish:vi.fn()};
    const api=createRegionAssets({parent,regions:[layout[1]],renderer:{backend:{gl}},
      assetLoader:{instantiate:()=>promise,stats:()=>({})}});
    api.update(['bridge']);
    await flush();
    const close=api.close();
    expect(api.close()).toBe(close);
    await flush();
    expect(gl.finish).not.toHaveBeenCalled();
    expect(api.status().residentSources).toEqual({});
    expect(api.status().residentVisualIds).toEqual([]);
    expect(api.root.parent).toBeNull();
    const object=new Group();object[RELEASE_RESOURCE]=dispose;
    resolve({object});
    const done=await close;
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(gl.finish).toHaveBeenCalledTimes(1);
    expect(done).toMatchObject({closed:true,pending:0,resident:0,loaded:0,canceled:1});
  });
  it('removes completed siblings when a region has one rejected model and reports failure',async()=>{
    const owned=new Group(),dispose=vi.fn();
    owned[RELEASE_RESOURCE]=dispose;
    const api=createRegionAssets({parent:new Group(),regions:[layout[0]],
      assetLoader:{async instantiate(id){if(id==='cheese')throw Error('load failed');return {object:owned};},
        stats:()=>({})}});
    api.update(['west']);
    await flush();
    expect(api.status()).toMatchObject({pending:0,resident:0,errors:1,ready:false,failed:['west']});
    expect(dispose).toHaveBeenCalledTimes(1);
    await api.close();
  });
  it('rejects invalid region updates without mutating the current selection',async()=>{
    const {loader}=mockProductionLoader();
    const api=createRegionAssets({parent:new Group(),regions:layout,assetLoader:loader});
    expect(()=>api.update(['unknown'])).toThrow(RangeError);
    expect(api.status()).toMatchObject({desired:0,pending:0,resident:0});
    await api.close();
  });
});
