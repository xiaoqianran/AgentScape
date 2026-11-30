import * as THREE from 'three';
import { VisualChunkStream } from '../../rendering/spatial/VisualChunkStream.js';
import { VisualChunkPipeline } from '../../rendering/spatial/VisualChunkPipeline.js';
import { selectTileCut } from './VisualTileCut.js';
import { transformGeneratedWorldBounds } from './GeneratedWorldCoordinates.js';
import { geometryPayloadBytes, validateVisualSource, VISUAL_INPUT_LIMIT } from './VisualChunkSource.js';

const MiB=1024*1024;
const positive=v=>Number.isSafeInteger(v)&&v>0;

// Activation distances use runtime meters. Reserve two levels per selected
// tile; encoded network input has its own budget and decode permits.
export function prepareVisualChunks(spec, coordinateSystem, metersPerUnit, loader) {
  const {loadRadius,retainRadius=loadRadius,tiles,hierarchy=null,targetScreenSpaceError=16,requireIntegrity=false,
    maxInputBytes=VISUAL_INPUT_LIMIT,maxResidentBytes=256*MiB,maxChunkBytes=Math.min(32*MiB,Math.floor(maxResidentBytes/2)),
    maxTiles=Math.min(24,Math.floor(maxResidentBytes/(2*maxChunkBytes))),concurrency=2,
    downloadConcurrency=concurrency,decodeConcurrency=1,decodeWorker=true,contentCache=typeof globalThis.window!=='undefined',
    maxEncodedBytes=Math.min(256*MiB,maxInputBytes*(downloadConcurrency+decodeConcurrency)),
    maxFirstDrawsPerFrame=2,maxFirstDrawBytesPerFrame=16*MiB}=spec;
  if(!Number.isFinite(loadRadius)||loadRadius<=0||!Number.isFinite(retainRadius)||retainRadius<loadRadius||
     !Array.isArray(tiles)||tiles.length>16384||!Number.isFinite(targetScreenSpaceError)||targetScreenSpaceError<1||targetScreenSpaceError>256)throw new TypeError('Invalid visual chunk range or tiles');
  if(typeof requireIntegrity!=='boolean'||typeof decodeWorker!=='boolean'||typeof contentCache!=='boolean'||![maxInputBytes,maxResidentBytes,maxChunkBytes,maxTiles,concurrency,
    downloadConcurrency,decodeConcurrency,maxEncodedBytes,maxFirstDrawsPerFrame,maxFirstDrawBytesPerFrame].every(positive)||
     maxInputBytes>VISUAL_INPUT_LIMIT||maxResidentBytes>512*MiB||maxChunkBytes>128*MiB||
     maxTiles>128||concurrency>8||downloadConcurrency>8||decodeConcurrency>4||
     maxEncodedBytes<maxInputBytes||maxEncodedBytes>256*MiB||
     maxFirstDrawsPerFrame>16||maxFirstDrawBytesPerFrame>128*MiB||
     maxTiles*2*maxChunkBytes>maxResidentBytes)throw new RangeError('Invalid visual chunk budget');
  if(typeof loader?.download!=='function'||(typeof loader?.decode!=='function'&&typeof loader?.createDecoder!=='function'))throw new TypeError('Invalid visual chunk loader');
  const options={requireIntegrity,maxInputBytes,maxGeometryBytes:Math.floor(maxChunkBytes/2),contentCache};
  const maxPending=Math.min(maxTiles*2,downloadConcurrency+decodeConcurrency+2);
  const ids=new Set();
  const entries=tiles.map(tile=>{
    if(!tile||typeof tile.id!=='string'||!tile.id||ids.has(tile.id)||!tile.source)throw new TypeError('Visual chunk requires a unique id and mesh source');
    ids.add(tile.id);
    const bounds=transformGeneratedWorldBounds(tile.bounds,coordinateSystem,metersPerUnit);
    if(tile.bounds.min.some((value,i)=>value>tile.bounds.max[i])||![...bounds.min,...bounds.max].every(Number.isFinite))throw new TypeError('Invalid visual chunk bounds');
    const levels=[];
    function add(source,distance){
      const {size}=validateVisualSource(typeof source==='string'?{url:source}:source,options);
      levels.push({id:tile.id,source,distance,matrix:tile.matrix,encodedReservation:size??maxInputBytes});
    }
    add(tile.source,0);
    if(tile.lods!=null&&(!Array.isArray(tile.lods)||tile.lods.length>8))throw new TypeError('Invalid visual chunk LODs');
    for(const lod of tile.lods??[]){
      if(!lod.source||!Number.isFinite(lod.distance)||lod.distance<=levels.at(-1).distance||lod.distance>loadRadius)
        throw new TypeError('Invalid visual chunk LOD source or distance');
      add(lod.source,lod.distance);
    }
    return {levels,box:new THREE.Box3(new THREE.Vector3(...bounds.min),new THREE.Vector3(...bounds.max))};
  });
  let tree=null;
  if(hierarchy){
    const byId=new Map(entries.map(entry=>[entry.levels[0].id,entry])),visited=new Set();
    const link=(node,depth=0)=>{
      const entry=byId.get(node?.id);
      if(!entry||entry.levels.length!==1||visited.has(node.id)||depth>16||
        !Number.isFinite(node.error)||node.error<0||!Array.isArray(node.children)||node.children.length>16||
        !Array.isArray(entry.levels[0].matrix)||entry.levels[0].matrix.length!==16||!entry.levels[0].matrix.every(Number.isFinite))
        throw new Error('TILESET_HIERARCHY_INVALID');
      visited.add(node.id);
      return {id:node.id,key:entry.levels[0],box:entry.box,error:node.error,children:node.children.map(child=>link(child,depth+1))};
    };
    tree=link(hierarchy);
    if(visited.size!==entries.length)throw new Error('TILESET_HIERARCHY_INVALID');
  }
  return (scene,onError,{renderer=null}={})=>{
    const group=new THREE.Group();group.name='GeneratedVisualChunks';
    group.userData.visualDecorationRoot=true;group.userData.navigationIgnore=true;
    scene.add(group);
    const decoder=loader.createDecoder?.({...options,decodeConcurrency,decodeWorker})??loader;
    const pipeline=new VisualChunkPipeline({downloadConcurrency,decodeConcurrency,maxEncodedBytes,maxJobs:maxPending,
      download:(source,signal)=>{decoder.prepare?.();return loader.download(source,signal,options);},
      decode:(source,signal)=>decoder.decode(source,signal,options),
      releaseDecoded:geometry=>geometry?.dispose()});
    const drawn=new WeakSet();
    const frustum=new THREE.Frustum(),projection=new THREE.Matrix4(),viewport=new THREE.Vector2();
    let activeCut=[],candidateCut=[];
    let frameStats={admitted:0,estimatedUploadBytes:0,oversize:false},firstDraws=0,oversizeFrames=0,peakFirstDraws=0,peakFirstDrawBytes=0;
    const stream=new VisualChunkStream({parent:group,onError,concurrency:maxPending,maxStarts:maxPending,
      maxChunks:maxTiles*2,maxBytes:maxResidentBytes,estimateBytes:()=>maxChunkBytes,
      measureBytes:mesh=>geometryPayloadBytes(mesh.geometry),
      async load(tile,signal){
        const geometry=await pipeline.load(tile.source,signal,tile.encodedReservation);
        let material;
        try{
          signal.throwIfAborted();
          if(geometryPayloadBytes(geometry)>maxChunkBytes)throw new Error('VISUAL_CHUNK_DECODE_LIMIT');
          material=new THREE.MeshBasicMaterial({vertexColors:Boolean(geometry.getAttribute('color')),side:THREE.DoubleSide});
          const mesh=new THREE.Mesh(geometry,material);
          mesh.name=tile.id;mesh.visible=!tree&&!renderer&&!group.getObjectByName(tile.id);
          if(tree){
            mesh.matrixAutoUpdate=false;mesh.matrix.fromArray(tile.matrix);
            mesh.matrixWorldNeedsUpdate=true;
            if(!geometry.boundingBox)geometry.computeBoundingBox();
            const transformed=geometry.boundingBox.clone().applyMatrix4(mesh.matrix);
            if([...transformed.min.toArray(),...transformed.max.toArray()].some(v=>!Number.isFinite(v)||Math.abs(v)>1000000))throw new Error('TILESET_LOCAL_COORDINATES_REQUIRED');
            // Stage uploads without overwriting visible parent color/depth.
            if(renderer){material.colorWrite=false;material.depthWrite=false;}
          }
          mesh.userData.navigationIgnore=true;
          if(renderer){
            if(!geometry.boundingSphere)geometry.computeBoundingSphere();
            mesh.onAfterRender=activeRenderer=>{
              if(activeRenderer===renderer&&!drawn.has(mesh)){drawn.add(mesh);firstDraws++;if(tree)mesh.frustumCulled=true;}
            };
          }
          return mesh;
        }catch(error){geometry.dispose();material?.dispose();throw error;}
      },
      release(mesh){mesh.onAfterRender=()=>{};mesh.geometry.dispose();mesh.material.dispose();}
    });

    // Three uploads vertex/index buffers lazily on first render. Admit
    // previously undrawn meshes only at a frame boundary, even if a camera
    // turns toward many decoded meshes. This is a draw-admission budget,
    // not a claim about GPU fences, driver memory or upload completion.
    function update(position,{camera=null}={}){
      frameStats={admitted:0,estimatedUploadBytes:0,oversize:false};
      if(camera){
        camera.updateMatrixWorld();
        projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(projection,camera.coordinateSystem,camera.reversedDepth);
      }
      if(tree)return updateTree(position,camera);
      const nearby=[];
      for(const tile of entries){
        const distance=tile.box.distanceToPoint(position);
        if(distance>retainRadius)continue;
        const active=tile.levels.some(level=>stream.resident.has(level)||stream.pending.has(level));
        if(distance>loadRadius&&!active)continue;
        nearby.push({tile,distance});
      }
      nearby.sort((a,b)=>a.distance-b.distance|| (a.tile.levels[0].id<b.tile.levels[0].id?-1:a.tile.levels[0].id>b.tile.levels[0].id?1:0));
      const desired=[],retained=[];
      for(const {tile,distance} of nearby.slice(0,maxTiles)){
        const selected=tile.levels.findLast(level=>distance>=level.distance);
        const selectedMesh=stream.resident.get(selected);
        const fallback=renderer
          ?tile.levels.find(level=>level!==selected&&drawn.has(stream.resident.get(level)))
          :tile.levels.find(level=>stream.resident.get(level)?.visible);
        let visible=fallback;
        if(selectedMesh&&(!renderer||drawn.has(selectedMesh)))visible=selected;
        else if(renderer&&camera&&selectedMesh){
          selectedMesh.updateWorldMatrix(true,false);
          const bytes=geometryPayloadBytes(selectedMesh.geometry)/2;
          const fits=frameStats.admitted<maxFirstDrawsPerFrame&&frameStats.estimatedUploadBytes+bytes<=maxFirstDrawBytesPerFrame;
          // A valid large chunk cannot starve forever: allow one oversize
          // first draw, with no additional admissions that frame.
          if(frustum.intersectsObject(selectedMesh)&&(fits||frameStats.admitted===0)){
            visible=selected;frameStats.admitted++;frameStats.estimatedUploadBytes+=bytes;
            frameStats.oversize=frameStats.estimatedUploadBytes>maxFirstDrawBytesPerFrame;
          }
        }
        for(const level of tile.levels){
          const mesh=stream.resident.get(level);
          if(mesh)mesh.visible=level===visible;
        }
        if(distance<=loadRadius)desired.push(selected);
        else if(stream.resident.has(selected)||stream.pending.has(selected))retained.push(selected);
        if(fallback&&fallback!==selected&&(!selectedMesh||!renderer||!drawn.has(selectedMesh))){
          // Keep the old drawn LOD until the selected level has actually
          // been rendered. In headless mode attachment is the commit point.
          if(renderer||!selectedMesh)retained.push(fallback);
        }
      }
      if(frameStats.oversize)oversizeFrames++;
      peakFirstDraws=Math.max(peakFirstDraws,frameStats.admitted);
      peakFirstDrawBytes=Math.max(peakFirstDrawBytes,frameStats.estimatedUploadBytes);
      stream.update(desired,retained);
      return status();
    }
    function updateTree(position,camera){
      const distance=tree.box.distanceToPoint(position);
      if(distance>(activeCut.length?retainRadius:loadRadius)){
        activeCut=[];candidateCut=[];stream.update([]);return status();
      }
      // Root is always published first. Each subsequent cut covers the
      // same full domain, with at most maxTiles nodes in either cut.
      const wanted=activeCut.length?selectTileCut(tree,{position,camera,frustum,
        viewportHeight:renderer?.getDrawingBufferSize?.(viewport)?.y||renderer?.getSize?.(viewport)?.y||540,
        targetError:targetScreenSpaceError,maxTiles,previous:new Set(activeCut)}):[tree];
      candidateCut=wanted;
      const complete=wanted.every(node=>{
        const mesh=stream.resident.get(node.key);
        return mesh&&(!renderer||drawn.has(mesh));
      });
      if(complete)activeCut=wanted;
      const activeKeys=new Set(activeCut.map(node=>node.key));
      const wantedKeys=new Set(wanted.map(node=>node.key));
      for(const [key,mesh] of stream.resident){
        mesh.visible=activeKeys.has(key);
        if(mesh.visible&&renderer&&!mesh.material.colorWrite){
          mesh.material.colorWrite=true;mesh.material.depthWrite=true;mesh.material.needsUpdate=true;
        }
        if(!mesh.visible&&renderer&&camera&&wantedKeys.has(key)&&!drawn.has(mesh)){
          const bytes=geometryPayloadBytes(mesh.geometry)/2;
          const fits=frameStats.admitted<maxFirstDrawsPerFrame&&frameStats.estimatedUploadBytes+bytes<=maxFirstDrawBytesPerFrame;
          if(fits||frameStats.admitted===0){
            // All nodes of the cut must be drawable, including offscreen
            // siblings. GPU clips them; first-draw budget still applies.
            mesh.visible=true;mesh.frustumCulled=false;
            frameStats.admitted++;frameStats.estimatedUploadBytes+=bytes;
            frameStats.oversize=frameStats.estimatedUploadBytes>maxFirstDrawBytesPerFrame;
          }
        }
      }
      if(frameStats.oversize)oversizeFrames++;
      peakFirstDraws=Math.max(peakFirstDraws,frameStats.admitted);
      peakFirstDrawBytes=Math.max(peakFirstDrawBytes,frameStats.estimatedUploadBytes);
      stream.update(wanted.map(node=>node.key),[...activeKeys]);
      return status();
    }
    const keyLabel=key=>tree?key.id:key.id+'@'+key.distance;
    function status(){
      const current=stream.status();
      let awaitingFirstDraw=0;
      if(renderer)for(const mesh of stream.resident.values())if(!drawn.has(mesh))awaitingFirstDraw++;
      return {...current,totalTiles:entries.length,maxTiles,...(tree?{hierarchy:{targetScreenSpaceError,active:activeCut.map(n=>n.id),candidate:candidateCut.map(n=>n.id),published:activeCut.length>0}}:{}),
        residentIds:current.residentIds.map(keyLabel),pendingIds:current.pendingIds.map(keyLabel),failed:current.failed.map(keyLabel),
        pipeline:pipeline.status(),...(decoder.status?{decoder:decoder.status()}:{}),...(contentCache&&loader.cacheStatus?{contentCache:loader.cacheStatus()}:{}),presentation:{frameAdmission:Boolean(renderer),awaitingFirstDraw,firstDraws,
          maxFirstDrawsPerFrame,maxFirstDrawBytesPerFrame,lastFrame:{...frameStats},oversizeFrames,peakFirstDraws,peakFirstDrawBytes}};
    }
    return {update,status,dispose(){activeCut=[];candidateCut=[];stream.dispose();pipeline.dispose();decoder.dispose?.();group.removeFromParent();}};
  };
}
