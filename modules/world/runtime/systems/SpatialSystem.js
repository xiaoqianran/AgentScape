import * as THREE from 'three';
import { visualComponentBounds } from '../spatial/VisualMeshBounds.js';
import {
  boxesOverlap,
  objectWorldPosition,
  spatialEntryAtRootPosition,
  spatialSnapshotEntry
} from '../spatial/SpatialSnapshot.js';

const roundVec = (vector) => vector.toArray().map((value) => Number(value.toFixed(3)));

import { SpatialQueries } from './SpatialQueries.js';
export class SpatialSystem extends SpatialQueries {
  constructor(options){super(options);this.raycaster=new THREE.Raycaster();}
  boundsEntry(id,bounds){
    const box=new THREE.Box3(new THREE.Vector3(...bounds.min),new THREE.Vector3(...bounds.max));
    return {id,bounds,box,center:box.getCenter(new THREE.Vector3()),size:box.getSize(new THREE.Vector3())};
  }
  entry(id,object){return spatialSnapshotEntry(id,object);}
  position(object){return objectWorldPosition(object);}
  point(x,y,z){return new THREE.Vector3(x,y,z);}
  translate(entry,from,to){return spatialEntryAtRootPosition(entry,from,to);}
  articulationSweep(node,rest,localAxis,jointType,current,target,samples) {
    const axis=new THREE.Vector3(...localAxis),position=new THREE.Vector3(...rest.position);
    const rotation=new THREE.Quaternion(...rest.rotation);
    const originalPosition=node.position.clone(),originalRotation=node.quaternion.clone();
    const swept=new THREE.Box3();
    try {
      for(let i=0;i<samples;i++){
        const coordinate=current+(target-current)*(samples===1?1:i/(samples-1));
        node.position.copy(position);
        if(jointType==='prismatic'){
          node.position.addScaledVector(axis,coordinate);
          node.quaternion.copy(rotation);
        }else node.quaternion.setFromAxisAngle(axis,coordinate).multiply(rotation);
        node.updateMatrixWorld(true);
        swept.union(new THREE.Box3().setFromObject(node));
      }
    }finally{
      node.position.copy(originalPosition);node.quaternion.copy(originalRotation);
      node.updateMatrixWorld(true);
    }
    return swept.isEmpty()?null:swept.expandByScalar(.02);
  }

  raycast(origin, direction, maxDistance = 100) {
    const rayOrigin = new THREE.Vector3(...origin);
    const rayDirection = new THREE.Vector3(...direction).normalize();
    this.raycaster.set(rayOrigin, rayDirection);
    this.raycaster.far = maxDistance;
    const roots = [...this.store.values()].filter(record=>record.active!==false).map(record=>record.object);
    const hits = this.raycaster.intersectObjects(roots, true);
    const results = [];
    const seen = new Set();
    for (const hit of hits) {
      let current = hit.object;
      while (current && !current.userData.instanceId) current = current.parent;
      const id = current?.userData.instanceId ?? null;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      results.push({ id, distance: Number(hit.distance.toFixed(3)), point: roundVec(hit.point) });
    }
    return results;
  }

  visualOverlapDisproved(id, otherId, cache = new Map()) {
    const meshBounds = key => {
      if (cache.has(key)) return cache.get(key);
      const record = this.store.has(key) ? this.store.get(key) : null;
      const boxes = [];
      let vertexBudget=100000,indexBudget=300000;
      let complete = record?.manifest?.capabilityLevel === 'visual';
      if (complete) {
        record.object.updateWorldMatrix(true, true);
        record.object.traverse(node => {
          if (!complete) return;
          if (node.isLine || node.isPoints || node.isSprite) { complete = false; return; }
          if (!node.isMesh) return;
          if (boxes.length >= 256 || node.isInstancedMesh || node.isSkinnedMesh || node.isBatchedMesh || node.geometry?.morphAttributes?.position?.length || !node.geometry?.getAttribute('position')) {
            complete = false; return;
          }
          if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
          const box = node.geometry.boundingBox?.clone().applyMatrix4(node.matrixWorld);
          if (!box || box.isEmpty() || ![...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite)) { complete = false; return; }
          const vertices=node.geometry.getAttribute('position').count,indices=node.geometry.getIndex()?.count;
          let components=null;
          if(indices!==undefined&&vertices<=vertexBudget&&indices<=indexBudget){
            vertexBudget-=vertices;indexBudget-=indices;
            components=visualComponentBounds(node.geometry,node.matrixWorld,256-boxes.length);
          }
          if(components)boxes.push(...components);
          else boxes.push(box);
        });
      }
      const result = complete && boxes.length ? boxes : null;
      cache.set(key, result);
      return result;
    };
    const left = meshBounds(id), right = meshBounds(otherId);
    if (!left || !right || left.length * right.length > 16384) return false;
    return !left.some(a => right.some(b => boxesOverlap(a,b)));
  }
  getSupportSurface(targetId, surfaceId, snapshot = null) {
    const native=this.nativeRecord(targetId);
    if(native){
      if(this.physics.manipulationBody(targetId).body!=='fixed')return null;
      const rotation=this.physics.getRotation(targetId),position=this.physics.getPosition(targetId);
      if(!rotation||!position||1-Math.abs(rotation[3])>1e-6)return null;
      const surface=surfaceId?native.manifest.surfaces.find(item=>item.id===surfaceId):native.manifest.surfaces[0];
      return surface?{targetId,id:surface.id,center:new THREE.Vector3(...position).add(new THREE.Vector3(...surface.localPosition)),size:[...surface.size]}:null;
    }
    const record = this.store.get(targetId);
    if (!snapshot?.has(targetId)) record.object.updateWorldMatrix(true, true);
    const surface = surfaceId
      ? record.manifest.surfaces?.find((item) => item.id === surfaceId)
      : record.manifest.surfaces?.[0];
    if (!surface) return null;

    const local = new THREE.Vector3(...surface.localPosition);
    const center = local.clone().applyMatrix4(record.object.matrixWorld);
    const size = surface.size || [1, 1];
    const scaleX = Math.abs(record.object.scale.x || 1);
    const scaleZ = Math.abs(record.object.scale.z || 1);
    return { targetId, id: surface.id, center, size: [size[0] * scaleX, size[1] * scaleZ] };
  }
  getReceptacle(targetId, receptacleId = null, snapshot = null) {
    const record = this.store.get(targetId);
    if (!snapshot?.has(targetId)) record.object.updateWorldMatrix(true, true);
    const definition = receptacleId
      ? record.manifest.receptacles?.find((item) => item.id === receptacleId)
      : record.manifest.receptacles?.[0];
    if (!definition) return null;
    const half = new THREE.Vector3(...definition.size).multiplyScalar(0.5);
    const center = new THREE.Vector3(...definition.localPosition);
    const box = new THREE.Box3(center.clone().sub(half), center.clone().add(half)).applyMatrix4(record.object.matrixWorld);
    return {
      targetId,
      id: definition.id,
      box,
      center: box.getCenter(new THREE.Vector3()),
      size: box.getSize(new THREE.Vector3())
    };
  }

}
