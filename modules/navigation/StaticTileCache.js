// Incremental static TileCache layers, using the public Recast 0.44 APIs.
// We never splice private Detour binary headers or mutate the active cache.
// A complete staged Detour cache is assembled from unchanged compressed layers
// plus newly rasterized dirty layers. Triangle equality is exact, not a hash.
const MAX_GRID_TILES=1024,MAX_REFERENCES=4_000_000,MAX_LAYER_BYTES=64*1024*1024;
const cancelled=()=>Object.assign(new Error('NAVMESH_CHANGED_DURING_BUILD'),{code:'NAVMESH_CHANGED_DURING_BUILD'});
const check=valid=>{if(!valid())throw cancelled();};
const must=(value,message)=>{if(!value)throw new Error(message);};
// Yield an actual task turn without Windows timer quantization or browser
// nested-timer clamping. This is cooperative scheduling, not a Worker.
function pause(){
  if(typeof globalThis.scheduler?.yield==='function')return globalThis.scheduler.yield();
  if(typeof globalThis.setImmediate==='function')return new Promise(resolve=>globalThis.setImmediate(resolve));
  if(typeof MessageChannel==='function')return new Promise(resolve=>{
    const channel=new MessageChannel();
    channel.port1.onmessage=()=>{channel.port1.close();channel.port2.close();resolve();};
    channel.port2.postMessage(null);
  });
  return new Promise(resolve=>setTimeout(resolve,0));
}

export function planStaticTiles(positions,indices,config,previous,minTiles=64){
  if(minTiles===Infinity)return null;
  positions=positions instanceof Float32Array?positions:Float32Array.from(positions);
  const {cs,ch,tileSize,walkableRadius}=config;
  if(!Number.isFinite(cs)||cs<=0||!Number.isFinite(ch)||ch<=0||!Number.isInteger(tileSize)||tileSize<8||tileSize>64||
    !Number.isInteger(walkableRadius)||walkableRadius<0||!indices.length||indices.length%3||positions.length%3)return null;
  const span=cs*tileSize,border=(walkableRadius+3)*cs;
  if(!Number.isFinite(span)||border>span||indices.length>9_000_000||positions.length>9_000_000)return null;
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(const index of indices){
    if(!Number.isInteger(index)||index<0||index*3+2>=positions.length)throw new Error('NAVIGATION_GEOMETRY_INVALID');
    for(let k=0;k<3;k++){
      const value=positions[index*3+k];
      if(!Number.isFinite(value))throw new Error('NAVIGATION_GEOMETRY_INVALID');
      min[k]=Math.min(min[k],value);max[k]=Math.max(max[k],value);
    }
  }
  const origin=[Math.floor(min[0]/span)*span,Math.floor(min[1]/4)*4,Math.floor(min[2]/span)*span];
  const top=Math.max(origin[1]+4,Math.ceil(max[1]/4)*4+4);
  const nx=Math.max(1,Math.ceil((max[0]-origin[0])/span)),nz=Math.max(1,Math.ceil((max[2]-origin[2])/span));
  if(!Number.isSafeInteger(nx*nz)||nx*nz<minTiles||nx*nz>MAX_GRID_TILES||(top-origin[1])/ch>60000)return null;
  // Include all build-affecting tuning values and exact grid bounds.
  const signature=JSON.stringify({config,origin,top,nx,nz});
  const compatible=previous?.signature===signature;
  const bins=Array.from({length:nx*nz},()=>[]);
  let references=0;
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
    const x0=Math.min(positions[a],positions[b],positions[c]),x1=Math.max(positions[a],positions[b],positions[c]);
    const z0=Math.min(positions[a+2],positions[b+2],positions[c+2]),z1=Math.max(positions[a+2],positions[b+2],positions[c+2]);
    // Include both sides of seams and the same Recast erosion padding.
    const low=(v,o)=>Math.max(0,Math.floor((v-o-border)/span-1e-8));
    const high=(v,o,n)=>Math.min(n-1,Math.floor((v-o+border)/span+1e-8));
    for(let z=low(z0,origin[2]);z<=high(z1,origin[2],nz);z++)
      for(let x=low(x0,origin[0]);x<=high(x1,origin[0],nx);x++){
        if(++references>MAX_REFERENCES)return null;
        bins[z*nx+x].push(indices[i],indices[i+1],indices[i+2]);
      }
  }
  const dirty=[];
  for(let i=0;i<bins.length;i++){
    const next=bins[i],before=compatible?previous.bins[i]:null;
    let same=Boolean(before&&before.length===next.length);
    if(same)for(let j=0;j<next.length&&same;j++)for(let k=0;k<3;k++){
      if(positions[next[j]*3+k]!==previous.positions[before[j]*3+k]){same=false;break;}
    }
    if(!same)dirty.push(i);
  }
  return {signature,origin,top,nx,nz,span,border,bins,dirty,compatible,
    positions:new Float32Array(positions),layers:compatible?previous.layers.slice():new Array(bins.length)};
}

function rasterize(core,context,vertices,plan,index,config,compressor){
  const bin=plan.bins[index];
  if(!bin.length)return [];
  const x=index%plan.nx,z=Math.floor(index/plan.nx);
  const {cs,ch,tileSize,walkableRadius,walkableHeight,walkableClimb,walkableSlopeAngle}=config;
  const border=walkableRadius+3,width=tileSize+2*border;
  const min=[plan.origin[0]+x*plan.span-plan.border,plan.origin[1],plan.origin[2]+z*plan.span-plan.border];
  const max=[plan.origin[0]+(x+1)*plan.span+plan.border,plan.top,plan.origin[2]+(z+1)*plan.span+plan.border];
  const triangles=new core.TrianglesArray(),areas=new core.TriangleAreasArray();
  let heightfield,compact,layers;
  try{
    triangles.copy(bin);areas.resize(bin.length/3);
    heightfield=core.allocHeightfield();
    must(core.createHeightfield(context,heightfield,width,width,min,max,cs,ch),'NAVIGATION_HEIGHTFIELD_FAILED');
    core.markWalkableTriangles(context,walkableSlopeAngle,vertices,plan.positions.length/3,triangles,bin.length/3,areas);
    must(core.rasterizeTriangles(context,vertices,plan.positions.length/3,triangles,areas,bin.length/3,heightfield,walkableClimb),'NAVIGATION_RASTERIZE_FAILED');
    core.filterLowHangingWalkableObstacles(context,walkableClimb,heightfield);
    core.filterLedgeSpans(context,walkableHeight,walkableClimb,heightfield);
    core.filterWalkableLowHeightSpans(context,walkableHeight,heightfield);
    compact=core.allocCompactHeightfield();
    must(core.buildCompactHeightfield(context,walkableHeight,walkableClimb,heightfield,compact),'NAVIGATION_COMPACT_FAILED');
    must(core.erodeWalkableArea(context,walkableRadius,compact),'NAVIGATION_EROSION_FAILED');
    layers=core.allocHeightfieldLayerSet();
    must(core.buildHeightfieldLayers(context,compact,border,walkableHeight,layers),'NAVIGATION_LAYERS_FAILED');
    if(layers.nlayers()>32)throw new Error('NAVIGATION_LAYER_LIMIT');
    const output=[];
    for(let i=0;i<layers.nlayers();i++){
      const layer=layers.layers(i),header=new core.Raw.dtTileCacheLayerHeader(),data=new core.TileCacheData();
      let heights,areaData,connections;
      try{
        header.magic=core.Detour.DT_TILECACHE_MAGIC;header.version=core.Detour.DT_TILECACHE_VERSION;
        header.tx=x;header.ty=z;header.tlayer=i;
        const a=layer.bmin(),b=layer.bmax();
        [a.x,a.y,a.z].forEach((v,k)=>header.set_bmin(k,v));
        [b.x,b.y,b.z].forEach((v,k)=>header.set_bmax(k,v));
        for(const name of ['width','height','minx','maxx','miny','maxy','hmin','hmax'])header[name]=layer[name]();
        heights=core.getHeightfieldLayerHeights(layer);areaData=core.getHeightfieldLayerAreas(layer);connections=core.getHeightfieldLayerCons(layer);
        const status=core.buildTileCacheLayer(compressor,header,heights,areaData,connections,data);
        must(!core.statusFailed(status),'NAVIGATION_COMPRESS_FAILED');
        output.push(data.toTypedArray());
      }finally{
        heights?.destroy();areaData?.destroy();connections?.destroy();data.destroy();core.Raw.destroy(header);
      }
    }
    return output;
  }finally{
    if(layers)core.freeHeightfieldLayerSet(layers);
    if(compact)core.freeCompactHeightfield(compact);
    if(heightfield)core.freeHeightfield(heightfield);
    areas.destroy();triangles.destroy();
  }
}

// Rasterization is independent of the live Detour owner. Only dirty layer
// bytes need cross the worker boundary; the geometry comparison state stays
// with the producer.
export async function rasterizeStaticLayers(core,plan,config,isCurrent,{cooperative=true}={}){
  const started=performance.now();
  let compressor,vertices,context;
  let bytes=0;
  try{
    compressor=new core.Raw.RecastFastLZCompressor();
    vertices=new core.VerticesArray();vertices.copy(plan.positions);
    context=new core.RecastBuildContext(false);
    for(let i=0;i<plan.dirty.length;i++){
      check(isCurrent);
      const index=plan.dirty[i];
      plan.layers[index]=rasterize(core,context,vertices,plan,index,config,compressor);
      for(const layer of plan.layers[index]){
        bytes+=layer.byteLength;
        if(bytes>MAX_LAYER_BYTES)throw new Error('NAVIGATION_LAYER_BUDGET');
      }
      if(cooperative&&(i+1)%16===0)await pause();
    }
    return performance.now()-started;
  }finally{
    context?.destroy();vertices?.destroy();
    if(compressor)core.Raw.destroy(compressor);
  }
}

// Cache data uses flags=0: the stream owns its WASM buffers explicitly until
// the native TileCache has been destroyed. No ambiguous ownership transfer.
export async function stageStaticTiles(core,generators,plan,config,isCurrent,{rasterizedMs=null}={}){
  const rasterMs=rasterizedMs??await rasterizeStaticLayers(core,plan,config,isCurrent);
  const started=performance.now();
  let compressor,allocator,meshProcess,tileCache,navMesh,query,cacheParams,navParams,initialized=false;
  const owned=[];
  let released=false;
  function dispose(){
    if(released)return;released=true;
    query?.destroy();
    if(initialized)tileCache.destroy();
    if(tileCache)core.Raw.destroy(tileCache.raw);
    navMesh?.destroy();
    for(const data of owned)data.destroy();
    if(meshProcess)core.Raw.destroy(meshProcess.raw);
    if(allocator)core.Raw.destroy(allocator);
    if(compressor)core.Raw.destroy(compressor);
  }
  try{
    compressor=new core.Raw.RecastFastLZCompressor();
    let count=0,compressedBytes=0;
    for(const layers of plan.layers)for(const bytes of layers){count++;compressedBytes+=bytes.byteLength;}
    if(compressedBytes>MAX_LAYER_BYTES||count>16384)throw new Error('NAVIGATION_LAYER_BUDGET');
    check(isCurrent);
    const maxTiles=2**Math.ceil(Math.log2(Math.max(4,plan.layers.length*4,count)));
    const maxPolys=2**(22-Math.log2(maxTiles));
    const {cs,ch,tileSize,walkableHeight,walkableRadius,walkableClimb,maxObstacles}=config;
    cacheParams=core.DetourTileCacheParams.create({orig:plan.origin,cs,ch,width:tileSize,height:tileSize,
      walkableHeight:walkableHeight*ch,walkableRadius:walkableRadius*cs,walkableClimb:walkableClimb*ch,
      maxSimplificationError:generators.tileCacheGeneratorConfigDefaults.maxSimplificationError,maxTiles,maxObstacles});
    allocator=new core.Raw.RecastLinearAllocator(32000);
    meshProcess=generators.createDefaultTileCacheMeshProcess();
    tileCache=new core.TileCache();
    initialized=tileCache.init(cacheParams,allocator,compressor,meshProcess);
    must(initialized,'NAVIGATION_TILE_CACHE_INIT_FAILED');
    navParams=core.NavMeshParams.create({orig:{x:plan.origin[0],y:plan.origin[1],z:plan.origin[2]},
      tileWidth:plan.span,tileHeight:plan.span,maxTiles,maxPolys});
    navMesh=new core.NavMesh();
    must(navMesh.initTiled(navParams),'NAVIGATION_TILE_NAVMESH_INIT_FAILED');
    for(let i=0;i<plan.layers.length;i++){
      check(isCurrent);
      for(const bytes of plan.layers[i]){
        const data=new core.UnsignedCharArray();owned.push(data);data.copy(bytes);
        must(!core.statusFailed(tileCache.addTile(data,0).status),'NAVIGATION_ADD_STATIC_TILE_FAILED');
      }
    }
    for(let i=0;i<plan.layers.length;i++){
      check(isCurrent);
      if(plan.layers[i].length)must(!core.statusFailed(tileCache.buildNavMeshTilesAt(i%plan.nx,Math.floor(i/plan.nx),navMesh)),'NAVIGATION_BUILD_STATIC_TILE_FAILED');
      if((i+1)%32===0)await pause();
    }
    check(isCurrent);
    const [positions,indices]=core.getNavMeshPositionsAndIndices(navMesh);
    if(!positions?.length||!indices?.length)throw Object.assign(new Error('NAVMESH_EMPTY'),{code:'NAVMESH_EMPTY'});
    query=new core.NavMeshQuery(navMesh);
    return {navMesh,tileCache,query,dispose,plan,metrics:{mode:plan.compatible?'incremental':'full-tiled',
      totalTiles:plan.layers.length,rasterizedTiles:plan.dirty.length,reusedTiles:plan.layers.length-plan.dirty.length,
      compressedBytes,rasterMs,assemblyMs:performance.now()-started}};
  }catch(error){dispose();throw error;}
  finally{
    if(cacheParams)core.Raw.destroy(cacheParams.raw);
    if(navParams)core.Raw.destroy(navParams.raw);
  }
}
