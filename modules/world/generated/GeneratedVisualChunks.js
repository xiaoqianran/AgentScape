import * as THREE from 'three';
import { GpuMeshlets, MAX_MESHLET_EXTRA_BYTES } from '../../rendering/GpuMeshlets.js';
import { VisualChunkStream } from '../../rendering/spatial/VisualChunkStream.js';
import { VisualChunkPipeline } from '../../rendering/spatial/VisualChunkPipeline.js';
import { FirstDrawBudget } from '../../rendering/spatial/FirstDrawBudget.js';
import { createTileCutSelector, planTileTransitions, applyReadyTileTransitions, prioritizeTileNodes, tileScreenSpaceError } from './VisualTileCut.js';
import { transformGeneratedWorldBounds } from './GeneratedWorldCoordinates.js';
import { geometryPayloadBytes, validateVisualSource, VISUAL_INPUT_LIMIT } from './VisualChunkSource.js';

const MiB=1024*1024;
const positive=v=>Number.isSafeInteger(v)&&v>0;

function buildTileIndex(tiles){
  const box=new THREE.Box3();
  for(const tile of tiles)box.union(tile.box);
  if(tiles.length<=16)return {box,tiles};
  const size=box.getSize(new THREE.Vector3());
  const axis=size.x>=size.y&&size.x>=size.z?'x':size.y>=size.z?'y':'z';
  tiles.sort((a,b)=>a.box.min[axis]-b.box.min[axis]);
  const mid=Math.floor(tiles.length/2);
  return {box,left:buildTileIndex(tiles.slice(0,mid)),right:buildTileIndex(tiles.slice(mid))};
}

// Activation distances use runtime meters. Reserve two levels per selected
// tile; encoded network input has its own budget and decode permits.
export function prepareVisualChunks(spec, coordinateSystem, metersPerUnit, loader) {
  const {loadRadius,retainRadius=loadRadius,tiles,hierarchy=null,targetScreenSpaceError=4,requireIntegrity=false,
    maxInputBytes=VISUAL_INPUT_LIMIT,maxResidentBytes=256*MiB,maxChunkBytes=Math.min(32*MiB,Math.floor(maxResidentBytes/2)),
    maxTiles=Math.min(24,Math.floor(maxResidentBytes/(2*maxChunkBytes))),concurrency=2,
    downloadConcurrency=concurrency,decodeConcurrency=1,decodeWorker=true,contentCache=typeof globalThis.window!=='undefined',
    maxEncodedBytes=Math.min(256*MiB,maxInputBytes*(downloadConcurrency+decodeConcurrency)),
    maxFirstDrawsPerFrame=2,maxFirstDrawBytesPerFrame=16*MiB,firstDrawTargetMs=null,gpuMeshletBytes=0,maxVisualBytes=maxResidentBytes+gpuMeshletBytes}=spec;
  if(!Number.isFinite(loadRadius)||loadRadius<=0||!Number.isFinite(retainRadius)||retainRadius<loadRadius||
     !Array.isArray(tiles)||tiles.length>16384||!Number.isFinite(targetScreenSpaceError)||targetScreenSpaceError<1||targetScreenSpaceError>256)throw new TypeError('Invalid visual chunk range or tiles');
  if(firstDrawTargetMs!==null&&(!Number.isFinite(firstDrawTargetMs)||firstDrawTargetMs<1||firstDrawTargetMs>100))throw new RangeError('Invalid first draw target');
  if(!positive(maxVisualBytes)||maxVisualBytes<maxResidentBytes||maxVisualBytes>512*MiB+MAX_MESHLET_EXTRA_BYTES)throw new RangeError('Invalid combined visual budget');
  if(!Number.isSafeInteger(gpuMeshletBytes)||gpuMeshletBytes<0||gpuMeshletBytes>MAX_MESHLET_EXTRA_BYTES)throw new RangeError('Invalid visual meshlet budget');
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
      const children=node.children.map(child=>link(child,depth+1));
      // A parent bounding volume must conservatively cover its descendants
      // for hierarchical rejection, even when a source has loose child boxes.
      const box=entry.box.clone();
      for(const child of children)box.union(child.box);
      entry.levels[0].bounds=entry.box;
      return {id:node.id,key:entry.levels[0],box,error:node.error,children};
    };
    tree=link(hierarchy);
    if(visited.size!==entries.length)throw new Error('TILESET_HIERARCHY_INVALID');
  }
  const tileIndex=!tree&&entries.length>16?buildTileIndex([...entries]):null;
  return (scene,onError,{renderer=null,meshletBudget=MAX_MESHLET_EXTRA_BYTES}={})=>{
    const group=new THREE.Group();group.name='GeneratedVisualChunks';
    group.userData.visualDecorationRoot=true;group.userData.navigationIgnore=true;
    scene.add(group);
    const decoder=loader.createDecoder?.({...options,decodeConcurrency,decodeWorker})??loader;
    const pipeline=new VisualChunkPipeline({downloadConcurrency,decodeConcurrency,maxEncodedBytes,maxJobs:maxPending,
      download:(source,signal)=>{decoder.prepare?.();return loader.download(source,signal,options);},
      decode:(source,signal)=>decoder.decode(source,signal,options),
      releaseDecoded:geometry=>geometry?.dispose()});
    const lastRequested=new WeakMap();
    const drawn=new WeakSet(),meshletAttempted=new WeakMap(),payloadBytes=new WeakMap();
    const drawBudget=new FirstDrawBudget({maxDraws:maxFirstDrawsPerFrame,maxBytes:maxFirstDrawBytesPerFrame,targetMs:firstDrawTargetMs});
    // Reserve the full original-geometry ceiling; optional acceleration
    // can never consume the space needed by an atomic LOD transition.
    const meshletLimit=Math.min(gpuMeshletBytes,meshletBudget,maxVisualBytes-maxResidentBytes);
    const meshlets=meshletLimit>0&&renderer?.backend?.isWebGPUBackend
      ?new GpuMeshlets(renderer,[],[],()=>{},{maxExtraBytes:meshletLimit}):null;
    let meshletAdmissions=0,meshletPeakBytes=0;
    function admitPublishedMeshlet(camera){
      // Never use an indirect path for the first draw or an unpublished LOD.
      // Give original geometry first draws precedence; at most one clone
      // is admitted on an otherwise idle upload frame.
      if(!meshlets||!camera||frameStats.admitted)return;
      for(const mesh of stream.resident.values()){
        if(!drawn.has(mesh)||!mesh.visible||!mesh.material.colorWrite||!mesh.material.depthWrite||
          mesh.geometry.index?.count<1536||!mesh.geometry.index||meshlets.batches.some(batch=>batch.source===mesh&&!batch.disposed))continue;
        const available=meshletLimit-meshlets.reservedBytes;
        // A budget rejection is not permanent. Retry only when free bytes
        // have increased; geometry is immutable and owned by this stream.
        if(meshletAttempted.has(mesh)&&available<=meshletAttempted.get(mesh))continue;
        meshletAttempted.set(mesh,available);
        // Nominal bytes bound includes the clone and potential compaction.
        // Do not consume an entire streaming frame for an optional optimization.
        const batch=meshlets.add(mesh,{maxAdmissionBytes:2*maxFirstDrawBytesPerFrame});
        if(batch){meshletAdmissions++;meshletPeakBytes=Math.max(meshletPeakBytes,meshlets.reservedBytes);}
        break;
      }
    }
    const frustum=new THREE.Frustum(),projection=new THREE.Matrix4(),viewport=new THREE.Vector2();
    const cutSelector=tree?createTileCutSelector(tree):null;
    let activeCut=[],candidateCut=[],targetCut=[],publishedTransitions=0,visibleError=null,targetVisibleError=null,qualityPending=false;
    let frameStats=drawBudget.frame,firstDraws=0,oversizeFrames=0,peakFirstDraws=0,peakFirstDrawBytes=0;
    const stream=new VisualChunkStream({parent:group,onError,concurrency:maxPending,maxStarts:maxPending,
      maxChunks:maxTiles*2,maxBytes:maxResidentBytes,estimateBytes:()=>maxChunkBytes,
      measureBytes:mesh=>payloadBytes.get(mesh),
      async load(tile,signal){
        const geometry=await pipeline.load(tile.source,signal,tile.encodedReservation);
        let material;
        try{
          signal.throwIfAborted();
          const bytes=geometryPayloadBytes(geometry);
          if(bytes>maxChunkBytes)throw new Error('VISUAL_CHUNK_DECODE_LIMIT');
          material=new THREE.MeshBasicMaterial({vertexColors:Boolean(geometry.getAttribute('color')),side:THREE.DoubleSide});
          const mesh=new THREE.Mesh(geometry,material);
          payloadBytes.set(mesh,bytes);
          mesh.name=tile.id;mesh.visible=!tree&&!renderer&&!group.getObjectByName(tile.id);
          if(tree){
            mesh.matrixAutoUpdate=false;mesh.matrix.fromArray(tile.matrix);
            mesh.matrixWorldNeedsUpdate=true;
            if(!geometry.boundingBox)geometry.computeBoundingBox();
            const transformed=geometry.boundingBox.clone().applyMatrix4(mesh.matrix);
            if([...transformed.min.toArray(),...transformed.max.toArray()].some(v=>!Number.isFinite(v)||Math.abs(v)>1000000))throw new Error('TILESET_LOCAL_COORDINATES_REQUIRED');
            // Reject false manifest bounds before relying on them to cull
            // the tile. The transformed AABB can be loose under rotations;
            // inspect actual vertices only if that inexpensive test fails.
            const tolerance=Math.max(1,...tile.bounds.min.toArray().map(Math.abs),...tile.bounds.max.toArray().map(Math.abs))*5e-7;
            const declared=tile.bounds.clone().expandByScalar(tolerance);
            if(!declared.containsBox(transformed)){
              const positions=geometry.getAttribute('position'),point=new THREE.Vector3();
              for(let i=0;i<positions.count;i++){
                point.fromBufferAttribute(positions,i).applyMatrix4(mesh.matrix);
                if(!declared.containsPoint(point))throw new Error('TILESET_CONTENT_OUTSIDE_BOUNDS');
              }
            }
            // Stage uploads without overwriting visible parent color/depth.
            if(renderer){material.colorWrite=false;material.depthWrite=false;}
          }
          mesh.userData.navigationIgnore=true;
          if(renderer){
            if(!geometry.boundingSphere)geometry.computeBoundingSphere();
            mesh.onAfterRender=activeRenderer=>{
              if(activeRenderer===renderer&&!drawn.has(mesh)){
                drawn.add(mesh);firstDraws++;if(tree)mesh.frustumCulled=true;
                // The first-draw hook has served its only purpose.
                mesh.onAfterRender=THREE.Object3D.prototype.onAfterRender;
              }
            };
          }
          return mesh;
        }catch(error){geometry.dispose();material?.dispose();throw error;}
      },
      release(mesh){meshlets?.remove(mesh);mesh.onAfterRender=()=>{};mesh.geometry.dispose();mesh.material.dispose();}
    });

    // Three uploads vertex/index buffers lazily on first render. Admit
    // previously undrawn meshes only at a frame boundary, even if a camera
    // turns toward many decoded meshes. This is a draw-admission budget,
    // not a claim about GPU fences, driver memory or upload completion.
    let testedTiles=0;
    function update(position,{camera=null}={}){
      frameStats=drawBudget.begin();
      if(camera){
        camera.updateWorldMatrix(true,false);
        projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(projection,camera.coordinateSystem,camera.reversedDepth);
      }
      if(tree)return updateTree(position,camera);
      const nearby=[];
      testedTiles=0;
      function consider(tile){
        testedTiles++;
        const distance=tile.box.distanceToPoint(position);
        if(distance>retainRadius)return;
        const active=tile.levels.some(level=>stream.resident.has(level)||stream.pending.has(level));
        if(distance>loadRadius&&!active)return;
        nearby.push({tile,distance});
      }
      function visit(node){
        if(node.box.distanceToPoint(position)>retainRadius)return;
        if(node.tiles){for(const tile of node.tiles)consider(tile);}
        else{visit(node.left);visit(node.right);}
      }
      if(tileIndex)visit(tileIndex);
      else for(const tile of entries)consider(tile);
      nearby.sort((a,b)=>a.distance-b.distance|| (a.tile.levels[0].id<b.tile.levels[0].id?-1:a.tile.levels[0].id>b.tile.levels[0].id?1:0));
      const desired=[],retained=[];
      for(const {tile,distance} of nearby.slice(0,maxTiles)){
        const previous=lastRequested.get(tile);
        const tracked=previous&&(stream.pending.has(previous)||stream.resident.has(previous));
        const selected=tile.levels.findLast(level=>{
          const margin=tracked?(level.distance>previous.distance?1.05:0.95):1;
          return distance>=level.distance*margin;
        });
        lastRequested.set(tile,selected);
        const selectedMesh=stream.resident.get(selected);
        const fallback=renderer
          ?tile.levels.find(level=>level!==selected&&drawn.has(stream.resident.get(level)))
          :tile.levels.find(level=>stream.resident.get(level)?.visible);
        let visible=fallback,staged=null;
        if(selectedMesh&&(!renderer||drawn.has(selectedMesh)))visible=selected;
        else if(renderer&&camera&&selectedMesh){
          selectedMesh.updateWorldMatrix(true,false);
          const bytes=payloadBytes.get(selectedMesh)/2;
          // A valid large chunk cannot starve forever: allow one oversize
          // first draw, with no additional admissions that frame.
          if(frustum.intersectsObject(selectedMesh)&&drawBudget.admit(bytes)){
            if(fallback)staged=selected;else visible=selected;
          }
        }
        for(const level of tile.levels){
          const mesh=stream.resident.get(level);
          if(mesh){
            mesh.visible=level===visible||level===staged;
            const write=level!==staged;
            if(renderer&&mesh.material.colorWrite!==write){
              mesh.material.colorWrite=write;mesh.material.depthWrite=write;mesh.material.needsUpdate=true;
            }
          }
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
      admitPublishedMeshlet(camera);
      return status();
    }
    function updateTree(position,camera){
      const distance=tree.box.distanceToPoint(position);
      if(distance>(activeCut.length?retainRadius:loadRadius)){
        activeCut=[];candidateCut=[];targetCut=[];visibleError=null;targetVisibleError=null;qualityPending=false;stream.update([]);return status();
      }
      const view={position,camera,frustum,viewportHeight:renderer?.getDrawingBufferSize?.(viewport)?.y||renderer?.getSize?.(viewport)?.y||540};
      targetCut=cutSelector.select({...view,targetError:targetScreenSpaceError,maxTiles,previous:new Set(activeCut)});
      const groups=planTileTransitions(tree,activeCut,targetCut,{...view,maxTiles});
      // The next cut can be an intermediate sibling level. Retain the old
      // cover until each local transaction has completed all first draws.
      const isReady=node=>{
        const mesh=stream.resident.get(node.key);
        return Boolean(mesh&&(!renderer||drawn.has(mesh)));
      };
      const next=applyReadyTileTransitions(activeCut,groups,{maxTiles,isReady});
      activeCut=prioritizeTileNodes(next.cut,view);
      publishedTransitions+=next.committed;
      const pending=planTileTransitions(tree,activeCut,targetCut,{...view,maxTiles});
      const wanted=new Set(activeCut);
      for(const change of pending){
        for(const node of change.remove)wanted.delete(node);
        for(const node of change.add)wanted.add(node);
      }
      candidateCut=prioritizeTileNodes([...wanted],view);
      const activeKeys=new Set(activeCut.map(node=>node.key));
      for(const [key,mesh] of stream.resident){
        mesh.visible=activeKeys.has(key);
        if(mesh.visible&&renderer&&!mesh.material.colorWrite){
          mesh.material.colorWrite=true;mesh.material.depthWrite=true;mesh.material.needsUpdate=true;
        }
      }
      // The order of network completions must not determine upload priority.
      // Stage visible tiles first, still covering complete sibling groups.
      const blockedKeys=new Set(pending.filter(change=>change.add.some(node=>stream.failed.has(node.key))).flatMap(change=>change.add.map(node=>node.key)));
      if(renderer&&camera)for(const node of candidateCut){
        const key=node.key,mesh=stream.resident.get(key);
        if(!mesh||activeKeys.has(key)||drawn.has(mesh)||blockedKeys.has(key))continue;
        const bytes=payloadBytes.get(mesh)/2;
        if(drawBudget.admit(bytes)){
          mesh.visible=true;mesh.frustumCulled=false;
        }
      }
      if(frameStats.oversize)oversizeFrames++;
      peakFirstDraws=Math.max(peakFirstDraws,frameStats.admitted);
      peakFirstDrawBytes=Math.max(peakFirstDrawBytes,frameStats.estimatedUploadBytes);
      const maxError=cut=>cut.length?cut.reduce((error,node)=>Math.max(error,tileScreenSpaceError(node,view)),0):null;
      visibleError=maxError(activeCut);targetVisibleError=maxError(targetCut);
      qualityPending=targetCut.length!==activeCut.length||targetCut.some(node=>!activeKeys.has(node.key));
      stream.update(candidateCut.map(node=>node.key),[...activeKeys]);
      admitPublishedMeshlet(camera);
      return status();
    }
    const keyLabel=key=>tree?key.id:key.id+'@'+key.distance;
    function status(){
      const current=stream.status();
      let awaitingFirstDraw=0;
      if(renderer)for(const mesh of stream.resident.values())if(!drawn.has(mesh))awaitingFirstDraw++;
      return {...current,totalTiles:entries.length,...(!tree?{testedTiles}:{}),maxTiles,...(tree?{hierarchy:{targetScreenSpaceError,selection:cutSelector.diagnostics(),active:activeCut.map(n=>n.id),candidate:candidateCut.map(n=>n.id),target:targetCut.map(n=>n.id),published:activeCut.length>0,publishedTransitions,visibleError,targetVisibleError,qualityPending,qualityLimited:targetVisibleError!==null&&targetVisibleError>targetScreenSpaceError*1.15}}:{}),
        residentIds:current.residentIds.map(keyLabel),pendingIds:current.pendingIds.map(keyLabel),failed:current.failed.map(keyLabel),
        ...(meshlets?{meshlets:{...meshlets.diagnostics(),admissions:meshletAdmissions,peakBytes:meshletPeakBytes,
          totalReservedBytes:current.reservedBytes+meshlets.reservedBytes}}:{}),
        residencyBudget:{maxBytes:maxVisualBytes,geometryLimit:maxResidentBytes,meshletLimit,geometryBytes:current.reservedBytes,meshletBytes:meshlets?.reservedBytes??0,totalBytes:current.reservedBytes+(meshlets?.reservedBytes??0)},
        pipeline:pipeline.status(),...(decoder.status?{decoder:decoder.status()}:{}),...(contentCache&&loader.cacheStatus?{contentCache:loader.cacheStatus()}:{}),presentation:{frameAdmission:Boolean(renderer),awaitingFirstDraw,firstDraws,
          maxFirstDrawsPerFrame,maxFirstDrawBytesPerFrame,budget:drawBudget.status(),lastFrame:{...frameStats},oversizeFrames,peakFirstDraws,peakFirstDrawBytes}};
    }
    return {update,status,
      hasMeshletCandidates:()=>Boolean(meshlets?.batches.some(b=>!b.disposed)),
      render(camera,draw,{hiz=null}={}){
        const measure=Boolean(renderer&&frameStats.admitted&&!drawBudget.measured);
        const before=firstDraws,start=measure?performance.now():0;
        const result=meshlets?meshlets.render(camera,draw,{hizOverride:hiz}):draw();
        if(measure&&firstDraws>before)drawBudget.observe(performance.now()-start);
        return result;
      },
      dispose(){activeCut=[];candidateCut=[];targetCut=[];visibleError=null;targetVisibleError=null;qualityPending=false;stream.dispose();meshlets?.dispose();pipeline.dispose();decoder.dispose?.();group.removeFromParent();}};
  };
}
