import * as core from '@recast-navigation/core';
import * as generators from '@recast-navigation/generators';
import {planStaticTiles,rasterizeStaticLayers} from './StaticTileCache.js';

// One trusted worker per building world, lazily started and terminated on
// cancellation/disposal. The worker owns comparison snapshots, never a
// live navmesh or the main thread's compressed layer arrays.
let library,previous=null,lastId=null;
async function prepare({id,base,geometry,settings,minTiles}){
  const started=performance.now();
  library??=core.init();
  await library;
  const [positions,indices]=generators.mergePositionsAndIndices(geometry);
  const plan=planStaticTiles(positions,indices,settings,base===lastId?previous:null,minTiles);
  if(!plan){previous=null;lastId=null;return {id,fallback:true};}
  const planMs=performance.now()-started;
  const rasterMs=plan.dirty.length?await rasterizeStaticLayers(core,plan,settings,()=>true,{cooperative:false}):0;
  const patches=plan.dirty.map(index=>({index,layers:plan.layers[index]}));
  const transfer=patches.flatMap(patch=>patch.layers.map(bytes=>bytes.buffer));
  const {signature,origin,top,nx,nz,span,border,dirty,compatible}=plan;
  // Detached compressed bytes are not retained; only comparison geometry
  // and an empty layer index are needed for the next revision.
  previous={...plan,layers:new Array(nx*nz)};
  lastId=id;
  self.postMessage({id,plan:{signature,origin,top,nx,nz,span,border,dirty,compatible},patches,planMs,rasterMs},transfer);
  return null;
}
self.onmessage=async({data})=>{
  try{
    const result=await prepare(data);
    if(result)self.postMessage(result);
  }catch(error){
    previous=null;lastId=null;
    self.postMessage({id:data.id,error:String(error?.message||error)});
  }
};
