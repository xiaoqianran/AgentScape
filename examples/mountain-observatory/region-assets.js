import { Box3, Group, Vector3 } from 'three';
import { AssetLoader } from '../../modules/asset/loading/AssetLoader.js';
import { VisualChunkStream } from '../../modules/rendering/spatial/VisualChunkStream.js';
import { disposeObject3D } from '../../modules/rendering/disposeObject3D.js';

const sources=Object.freeze({
  cabinet:'/assets/cabinet.glb',
  cheese:'/assets/freight/cheesebox-01-1k.glb',
  robot:'/assets/agent-robot.glb'
});
const manifests=Object.fromEntries(Object.entries(sources).map(([id,url])=>
  [id,Object.freeze({id,source:Object.freeze({kind:'glb',url})})]));
const cancelled=()=>Object.assign(new Error('OBSERVATORY_REGION_CANCELLED'),{code:'OBSERVATORY_REGION_CANCELLED'});

function normalize(regions) {
  if(!Array.isArray(regions)||!regions.length)throw new TypeError('Observatory asset regions required');
  const byId=new Map(), identities=new Set();
  for(const region of regions){
    const {id,assets}=region ?? {};
    if(typeof id!=='string'||!id||byId.has(id)||!Array.isArray(assets)||!assets.length)
      throw new TypeError('Invalid observatory asset region');
    const descriptors=assets.map((spec,index)=>{
      const {asset,position,size,yaw=0,id:visualId=id+'.'+index}=spec??{};
      if(!Object.hasOwn(sources,asset)||!Array.isArray(position)||position.length!==3||!position.every(Number.isFinite)||
        !Number.isFinite(yaw)||(size!=null&&(!Number.isFinite(size)||size<=0))||
        typeof visualId!=='string'||!visualId||identities.has(visualId))
        throw new TypeError('Invalid observatory asset placement');
      identities.add(visualId);
      return {asset,position:[...position],size,yaw,visualId};
    });
    byId.set(id,descriptors);
  }
  return byId;
}

function place(root,{position,size,yaw,visualId}) {
  const visual=new Group();
  visual.name=visualId;
  visual.userData.visualAssetId=visualId;
  if(size!=null){
    const bounds=new Box3().setFromObject(root), extent=bounds.getSize(new Vector3());
    const largest=Math.max(extent.x,extent.y,extent.z);
    if(bounds.isEmpty()||!Number.isFinite(largest)||largest<=0)
      throw new Error('Observatory asset has no finite bounds: '+visualId);
    const center=bounds.getCenter(new Vector3());
    // Move a transform wrapper, not the loaded template or underlying
    // geometry. The asset pivots about the center of its ground footprint.
    const aligned=new Group();
    aligned.position.set(-center.x,-bounds.min.y,-center.z);
    aligned.add(root);
    const scaled=new Group();
    scaled.scale.setScalar(size/largest);
    scaled.add(aligned);
    visual.add(scaled);
  }else visual.add(root);
  visual.position.fromArray(position);
  visual.rotation.y=yaw;
  return visual;
}

async function acquireRegion(id,descriptors,loader,signal) {
  const group=new Group();
  group.name='observatory-region:'+id;
  group.userData.visualRegionId=id;
  const results=await Promise.allSettled(descriptors.map(spec=>
    Promise.resolve().then(()=>{
      if(signal.aborted)throw cancelled();
      return loader.instantiate(spec.asset,{signal});
    })));
  const owned=results.flatMap(result=>result.status==='fulfilled'?[result.value.object]:[]);
  function dispose(){
    group.removeFromParent();
    let failure;
    for(const object of owned.splice(0)){
      try{disposeObject3D(object);}catch(error){failure??=error;}
    }
    group.clear();
    if(failure)throw failure;
  }
  try{
    if(signal.aborted)throw cancelled();
    const missing=results.find(result=>result.status==='rejected');
    if(missing)throw missing.reason;
    descriptors.forEach((spec,index)=>group.add(place(owned[index],spec)));
    return {object:group,dispose};
  }catch(error){dispose();throw error;}
}

// Presentation-only ownership. Caller supplies region selection (and optional
// retained IDs) each update; navigation and collision never enter this root.
export function createRegionAssets({parent,regions,renderer,assetLoader}={}) {
  if(!parent?.isObject3D)throw new TypeError('Observatory visual parent required');
  const byId=normalize(regions);
  const loader=assetLoader??new AssetLoader({
    registry:{getManifest:id=>manifests[id],has:id=>Object.hasOwn(manifests,id)}
  });
  if(typeof loader.instantiate!=='function'||typeof loader.stats!=='function')
    throw new TypeError('Observatory asset loader requires instantiate and stats');
  if(renderer&&!assetLoader)loader.configureRenderer(renderer);
  const root=new Group(),pending=new Set();
  root.name='observatory-regional-assets';
  const stream=new VisualChunkStream({
    parent:root,maxChunks:byId.size,concurrency:2,maxStarts:2,
    load(id,signal){
      const operation=acquireRegion(id,byId.get(id),loader,signal);
      pending.add(operation);
      // Observe both outcomes without creating a floating rejected promise.
      operation.then(()=>pending.delete(operation),()=>pending.delete(operation));
      return operation;
    },
    objectOf:region=>region.object,release:region=>region.dispose()
  });
  parent.add(root);
  const status=()=>{
    const state=stream.status(), counts=new Map(), residentVisualIds=[];
    for(const id of state.residentIds)for(const {asset,visualId} of byId.get(id)){
      counts.set(asset,(counts.get(asset)??0)+1);
      residentVisualIds.push(visualId);
    }
    return {...state,asset:loader.stats(),residentSources:Object.fromEntries([...counts].sort()),
      residentVisualIds:residentVisualIds.sort()};
  };
  const verifyIds=ids=>{
    if(!Array.isArray(ids)||ids.some(id=>!byId.has(id)))throw new RangeError('Unknown observatory region');
    return ids;
  };
  let closing;
  return {
    root,status,
    update(ids,retainIds=[]){
      if(!closing&&!stream.closed)stream.update(verifyIds(ids),verifyIds(retainIds));
      return status();
    },
    close(){
      closing??=Promise.resolve().then(async()=>{
        stream.dispose();
        root.removeFromParent();
        try{
          await Promise.allSettled([...pending]);
          const backend=renderer?.backend;
          if(backend?.device?.queue)await backend.device.queue.onSubmittedWorkDone();
          else backend?.gl?.finish();
        }finally{if(!assetLoader)loader.gltfLoader.dispose();}
        const end=status();
        if(end.faulted||end.disposeErrors||end.pending||end.resident)
          throw new Error('Observatory regional asset cleanup incomplete');
        return end;
      });
      return closing;
    }
  };
}
