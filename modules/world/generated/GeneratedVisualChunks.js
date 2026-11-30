import * as THREE from 'three';
import { VisualChunkStream } from '../../rendering/spatial/VisualChunkStream.js';
import { transformGeneratedWorldBounds } from './GeneratedWorldCoordinates.js';
import { geometryPayloadBytes, validateVisualSource, VISUAL_INPUT_LIMIT } from './VisualChunkSource.js';

const MiB=1024*1024;
const positive=v=>Number.isSafeInteger(v)&&v>0;

// Bounds use source coordinates. Activation distances use runtime meters.
// Reserve two levels per selected tile so LOD replacement can complete
// without dropping its old visible mesh or overrunning residency limits.
export function prepareVisualChunks(spec, coordinateSystem, metersPerUnit, loadGeometry) {
  const {loadRadius,retainRadius=loadRadius,tiles,requireIntegrity=false,
    maxInputBytes=VISUAL_INPUT_LIMIT,maxResidentBytes=256*MiB,maxChunkBytes=Math.min(32*MiB,Math.floor(maxResidentBytes/2)),
    maxTiles=Math.min(24,Math.floor(maxResidentBytes/(2*maxChunkBytes))),concurrency=2}=spec;
  if(!Number.isFinite(loadRadius)||loadRadius<=0||!Number.isFinite(retainRadius)||retainRadius<loadRadius||
     !Array.isArray(tiles)||tiles.length>16384)throw new TypeError('Invalid visual chunk range or tiles');
  if(typeof requireIntegrity!=='boolean'||![maxInputBytes,maxResidentBytes,maxChunkBytes,maxTiles,concurrency].every(positive)||
     maxInputBytes>VISUAL_INPUT_LIMIT||maxResidentBytes>512*MiB||maxChunkBytes>128*MiB||
     maxTiles>128||concurrency>8||maxTiles*2*maxChunkBytes>maxResidentBytes)throw new RangeError('Invalid visual chunk budget');
  const options={requireIntegrity,maxInputBytes,maxGeometryBytes:Math.floor(maxChunkBytes/2)};
  const ids=new Set();
  const entries=tiles.map(tile=>{
    if(!tile||typeof tile.id!=='string'||!tile.id||ids.has(tile.id)||!tile.source)throw new TypeError('Visual chunk requires a unique id and mesh source');
    ids.add(tile.id);
    const bounds=transformGeneratedWorldBounds(tile.bounds,coordinateSystem,metersPerUnit);
    if(tile.bounds.min.some((value,i)=>value>tile.bounds.max[i])||![...bounds.min,...bounds.max].every(Number.isFinite))throw new TypeError('Invalid visual chunk bounds');
    const levels=[];
    function add(source,distance){
      validateVisualSource(typeof source==='string'?{url:source}:source,options);
      levels.push({id:tile.id,source,distance});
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
  return (scene,onError)=>{
    const group=new THREE.Group();group.name='GeneratedVisualChunks';
    group.userData.visualDecorationRoot=true;group.userData.navigationIgnore=true;
    scene.add(group);
    const stream=new VisualChunkStream({parent:group,onError,concurrency,maxStarts:concurrency,
      maxChunks:maxTiles*2,maxBytes:maxResidentBytes,estimateBytes:()=>maxChunkBytes,
      measureBytes:mesh=>geometryPayloadBytes(mesh.geometry),
      async load(tile,signal){
        const geometry=await loadGeometry(tile.source,signal,options);
        let material;
        try{
          signal.throwIfAborted();
          if(geometryPayloadBytes(geometry)>maxChunkBytes)throw new Error('VISUAL_CHUNK_DECODE_LIMIT');
          material=new THREE.MeshBasicMaterial({vertexColors:Boolean(geometry.getAttribute('color')),side:THREE.DoubleSide});
          const mesh=new THREE.Mesh(geometry,material);
          mesh.name=tile.id;mesh.visible=!group.getObjectByName(tile.id);
          mesh.userData.navigationIgnore=true;
          return mesh;
        }catch(error){geometry.dispose();material?.dispose();throw error;}
      },
      release(mesh){mesh.geometry.dispose();mesh.material.dispose();}
    });
    function update(position){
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
        const fallback=tile.levels.find(level=>stream.resident.get(level)?.visible);
        const visible=selectedMesh?selected:fallback;
        for(const level of tile.levels){
          const mesh=stream.resident.get(level);
          if(mesh)mesh.visible=level===visible;
        }
        if(distance<=loadRadius)desired.push(selected);
        else if(stream.resident.has(selected)||stream.pending.has(selected))retained.push(selected);
        if(visible&&visible!==selected)retained.push(visible);
      }
      return stream.update(desired,retained);
    }
    const keyLabel=key=>key.id+'@'+key.distance;
    return {
      update,
      status(){const status=stream.status();return {...status,totalTiles:entries.length,maxTiles,
        residentIds:status.residentIds.map(keyLabel),pendingIds:status.pendingIds.map(keyLabel),failed:status.failed.map(keyLabel)};},
      dispose(){stream.dispose();group.removeFromParent();}
    };
  };
}
