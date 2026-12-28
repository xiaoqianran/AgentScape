import { nativeCarryRecord } from '../interaction/NativePhysicalTarget.js';
import { SpatialCenterQuery } from '../spatial/SpatialCenterQuery.js';
import { worldPoseOf } from '../ObjectTransform.js';
import { boxesOverlap,containsBox,containsInReceptacle,expanded,entryFromBounds,xyz,distance2,supportLocalHalfSize,supportLocalOffset,supportWorldOffset,supportSurfaceFromPose } from '../spatial/SpatialValues.js';
export class SpatialQueries {
  constructor({ store, entities=null, physics=null, centerIndexFactory=null }) {
    this.centerIndexFactory=centerIndexFactory;
    this.store = store;
    this.entities=entities;this.physics=physics;
  }

  boundsEntry(id,bounds){return entryFromBounds(id,bounds.min,bounds.max);}
  snapshotNative(id,entity) { return this.entry(id,entity.object); }

  snapshotObject(id) {
    return this.entry(id, this.store.get(id).object);
  }

  snapshot() {
    const snapshot = new Map();
    for (const [id, record] of this.store.entries()) if (record.active !== false) snapshot.set(id, this.entry(id, record.object));
    return snapshot;
  }

  nativeRecord(id){return nativeCarryRecord(this.entities,this.physics,id);}
  interactionRecord(id){return this.store.has(id)?this.store.get(id):this.nativeRecord(id);}
  interactionBounds(id){
    if(this.store.has(id))return this.getBounds(id);
    const bounds=this.nativeRecord(id)?this.physics.manipulationBounds(id):null;
    if(!bounds)throw Object.assign(new Error('TARGET_PHYSICS_UNAVAILABLE'),{code:'TARGET_PHYSICS_UNAVAILABLE'});
    return bounds;
  }
  interactionPosition(id){
    return this.nativeRecord(id)?this.point(...this.physics.getPosition(id)):this.position(this.store.get(id).object);
  }
  placementSnapshot(subjectId,targetId){
    const snapshot=this.snapshot();
    if(!this.nativeRecord(subjectId)&&!this.nativeRecord(targetId))return snapshot;
    for(const entity of this.entities?.list({source:'native',capability:'physics'})||[]){
      const bounds=this.nativeRecord(entity.id)?this.physics.manipulationBounds(entity.id):null;
      if(!bounds)continue;
      snapshot.set(entity.id,this.boundsEntry(entity.id,bounds));
    }
    return snapshot;
  }

  getBounds(id, snapshot = null) {
    return snapshot?.get(id)?.bounds || this.entry(id, this.store.get(id).object).bounds;
  }

  debugSnapshot({ snapshot = this.snapshot(), overlapMargin = 0.01 } = {}) {
    const bounds = [...snapshot.values()].map((entry) => structuredClone(entry.bounds));
    const overlapPairs = this.overlapPairs({ margin: overlapMargin, snapshot });
    return {
      schemaVersion: 2,
      source: 'spatial',
      bounds,
      overlapPairs,
      metrics: {
        objectCount: bounds.length,
        overlapPairCount: overlapPairs.length,
        overlapMargin
      }
    };
  }

  captureCenterQuery({snapshot=this.snapshot(),indexed=true}={}){
    return new SpatialCenterQuery(snapshot,{indexed,centerIndexFactory:this.centerIndexFactory});
  }

  findNearby(id, radius = 2, snapshot = null) {
    const localSnapshot = snapshot || this.snapshot();
    const source = localSnapshot.get(id);
    if (!source||!Number.isFinite(radius)||radius<0) return [];
    const query=this.captureCenterQuery({snapshot:localSnapshot,indexed:false});
    return query.within(xyz(source.center),radius,{excludeId:id})
      .filter(({id:otherId})=>this.store.has(otherId))
      .map(({id:otherId,distance})=>({id:otherId,asset:this.store.get(otherId).assetId,distance:Number(distance.toFixed(3))}))
      .sort((left,right)=>left.distance-right.distance);
  }


  overlappingIds(id, { ignore = [], margin = 0.01, snapshot = null } = {}) {
    const localSnapshot = snapshot || this.snapshot();
    const source = localSnapshot.get(id);
    if (!source) return [];
    const ignored = new Set([id, ...ignore]);
    const overlaps = [];
    for (const [otherId] of this.store.entries()) {
      if (ignored.has(otherId)) continue;
      const other = localSnapshot.get(otherId);
      if (other && boxesOverlap(source.box, other.box, margin)) overlaps.push(otherId);
    }
    return overlaps;
  }

  overlapPairs({ margin = 0.01, snapshot = this.snapshot() } = {}) {
    const entries = [...snapshot].map(([id, { box }], index) => ({ id, box, index }));
    const pairs = [];
    const bruteForce = () => {
      for (let left = 0; left < entries.length; left++) {
        for (let right = left + 1; right < entries.length; right++) {
          if (boxesOverlap(entries[left].box, entries[right].box, margin)) pairs.push([entries[left].id, entries[right].id]);
        }
      }
      return pairs;
    };
    // Small scenes do not benefit from sorting. Keep the original predicate for
    // all candidates, including touching/degenerate bounds and nonfinite input.
    if (entries.length < 64) return bruteForce();
    const axes = ['x', 'y', 'z'];
    const ranges = axes.map(axis => {
      let min = Infinity, max = -Infinity;
      for (const { box } of entries) {
        if (!Number.isFinite(box.min[axis]) || !Number.isFinite(box.max[axis])) return NaN;
        min = Math.min(min, box.min[axis]);
        max = Math.max(max, box.min[axis]);
      }
      return max - min;
    });
    if (ranges.some(range => !Number.isFinite(range))) return bruteForce();
    const axis = axes[ranges.indexOf(Math.max(...ranges))];
    // A densely overlapping axis cannot prune enough candidates to offset
    // pair ordering and bucket allocation; use the cheap original path.
    const averageExtent = entries.reduce((sum,{box}) => sum + Math.max(0,box.max[axis]-box.min[axis]),0)/entries.length;
    if (averageExtent >= Math.max(...ranges)/2) return bruteForce();
    const ordered = [...entries].sort((a,b) => a.box.min[axis] - b.box.min[axis] || a.index - b.index);
    const buckets = Array.from({length:entries.length}, () => []);
    for (let left = 0; left < ordered.length; left++) {
      const a = ordered[left];
      for (let right = left + 1; right < ordered.length; right++) {
        const b = ordered[right];
        // The un-inset interval is conservative for the exact overlap test.
        if (b.box.min[axis] > a.box.max[axis]) break;
        if (boxesOverlap(a.box,b.box,margin)) buckets[Math.min(a.index,b.index)].push(Math.max(a.index,b.index));
      }
    }
    // Preserve the snapshot's original pair ordering for deterministic findings.
    for (let left = 0; left < buckets.length; left++) {
      for (const right of buckets[left].sort((a,b) => a-b)) pairs.push([entries[left].id,entries[right].id]);
    }
    return pairs;
  }

  containmentGeometry(subjectId, targetId, { receptacleId = null, tolerance = 0.02, snapshot = null } = {}) {
    const localSnapshot = snapshot || this.snapshot();
    const subject = localSnapshot.get(subjectId);
    const target = localSnapshot.get(targetId);
    if (!subject) return { inside: false, reason: 'SUBJECT_MISSING', evidence: 'spatial-geometry' };
    if (!target) return { inside: false, reason: 'TARGET_MISSING', evidence: 'spatial-geometry' };
    if(subject.bounds?.geometryAvailable===false||target.bounds?.geometryAvailable===false)return {inside:false,reason:'GEOMETRY_UNAVAILABLE',evidence:'spatial-geometry'};
    const record = this.store.get(targetId);
    const receptacles = record.manifest.receptacles || [];
    if (receptacles.length) {
      const candidates = receptacleId ? receptacles.filter((item) => item.id === receptacleId) : receptacles;
      if (!candidates.length) return { inside: false, reason: 'RECEPTACLE_MISSING', receptacleId, evidence: 'spatial-geometry' };
      for (const definition of candidates) {
        const receptacle = this.getReceptacle(targetId, definition.id, localSnapshot);
        if (receptacle && containsInReceptacle(subject.box,definition,this.supportPose(record,targetId,localSnapshot),tolerance)) return {
          inside: true,
          subjectId,
          targetId,
          receptacleId: definition.id,
          mode: 'receptacle',
          tolerance,
          evidence: 'spatial-geometry'
        };
      }
      return { inside: false, reason: 'OUTSIDE_RECEPTACLE', subjectId, targetId, receptacleId, tolerance, evidence: 'spatial-geometry' };
    }
    const inside=containsBox(expanded(target.box,tolerance),subject.box);
    return {
      inside,
      subjectId,
      targetId,
      receptacleId: null,
      mode: 'bounds',
      tolerance,
      evidence: 'spatial-geometry',
      ...(inside ? {} : { reason: 'OUTSIDE_TARGET_BOUNDS' })
    };
  }

  findFreeSpaceInside(objectId, targetId, { receptacleId = null, clearance = 0.03, grid = 3, ignore = [], poseClear = null } = {}) {
    const objectRecord = this.store.get(objectId);
    const snapshot = this.snapshot();
    const receptacle = this.getReceptacle(targetId, receptacleId, snapshot);
    if (!receptacle) return null;
    const entry = snapshot.get(objectId);
    if(!entry||entry.bounds?.geometryAvailable===false)return null;
    const currentRoot = this.position(objectRecord.object);
    const { box: bounds, size } = entry;
    if (size.x + clearance * 2 > receptacle.size.x || size.y + clearance * 2 > receptacle.size.y || size.z + clearance * 2 > receptacle.size.z) return null;
    const rootToCenterX = currentRoot.x - entry.center.x;
    const rootToCenterZ = currentRoot.z - entry.center.z;
    const rootToBottomY = currentRoot.y - bounds.min.y;
    const halfX = size.x / 2 + clearance;
    const halfZ = size.z / 2 + clearance;
    const usableX = Math.max(0, receptacle.size.x / 2 - halfX);
    const usableZ = Math.max(0, receptacle.size.z / 2 - halfZ);
    const candidates = [];
    for (let x = 0; x < grid; x++) {
      for (let z = 0; z < grid; z++) {
        const nx = grid === 1 ? 0 : (x / (grid - 1)) * 2 - 1;
        const nz = grid === 1 ? 0 : (z / (grid - 1)) * 2 - 1;
        candidates.push(this.point(
          receptacle.center.x + nx * usableX + rootToCenterX,
          receptacle.box.min.y + clearance + rootToBottomY,
          receptacle.center.z + nz * usableZ + rootToCenterZ
        ));
      }
    }
    candidates.sort((left, right) => distance2(left,receptacle.center)-distance2(right,receptacle.center));
    for (const candidate of candidates) {
      const candidateSnapshot = new Map(snapshot);
      candidateSnapshot.set(objectId, this.translate(entry, currentRoot, candidate));
      const containment = this.containmentGeometry(objectId, targetId, { receptacleId: receptacle.id, tolerance: 0, snapshot: candidateSnapshot });
      const overlaps = this.overlappingIds(objectId, { ignore: [targetId, ...ignore], margin: clearance / 2, snapshot: candidateSnapshot });
      const physics = poseClear ? poseClear(xyz(candidate)) : { checked: true, clear: true };
      if (containment.inside && !overlaps.length && physics?.checked && physics.clear) return candidate;
    }
    return null;
  }

  supportPose(record){return worldPoseOf(record.object);}
  getSupportSurface(targetId,surfaceId,snapshot=null){
    const record=this.interactionRecord(targetId);
    if(!record||record.active===false)return null;
    const surface=surfaceId?record.manifest.surfaces?.find(s=>s.id===surfaceId):record.manifest.surfaces?.[0];
    if(!surface)return null;
    let pose;
    if(record.source==='native'){
      if(this.physics.manipulationBody(targetId)?.body!=='fixed')return null;
      const position=this.physics.getPosition(targetId),quaternion=this.physics.getRotation(targetId);
      if(!position||!quaternion)return null;
      pose={position,quaternion,scale:[1,1,1]};
    }else pose=this.supportPose(record,targetId,snapshot);
    return supportSurfaceFromPose(targetId,surface,pose,center=>this.point(...center));
  }
  supportGeometry(subjectId, targetId, { surfaceId = null, tolerance = 0.12, snapshot = null } = {}) {
    const localSnapshot = snapshot || this.placementSnapshot(subjectId,targetId);
    const subject = localSnapshot.get(subjectId);
    if (!subject) return { supported: false, reason: 'SUBJECT_MISSING', evidence: 'spatial-geometry' };
    if(subject.bounds?.geometryAvailable===false)return {supported:false,reason:'GEOMETRY_UNAVAILABLE',evidence:'spatial-geometry'};
    const surface = this.getSupportSurface(targetId, surfaceId, localSnapshot);
    if (!surface) return { supported: false, reason: 'SURFACE_MISSING', evidence: 'spatial-geometry' };
    const [x,z]=supportLocalOffset(surface,subject.center.x-surface.center.x,subject.center.z-surface.center.z);
    const [halfX,halfZ]=supportLocalHalfSize(surface,subject.size.x/2,subject.size.z/2);
    // withinX/Z denote the authored local footprint, not its enclosing world AABB.
    const withinX=Math.abs(x)+halfX<=surface.size[0]/2+.05;
    const withinZ=Math.abs(z)+halfZ<=surface.size[1]/2+.05;
    const verticalGap = subject.box.min.y - surface.center.y;
    const gap = Math.abs(verticalGap);
    const aboveSurface = verticalGap >= -0.03;
    return {
      supported: withinX && withinZ && aboveSurface && gap <= tolerance,
      subjectId,
      targetId,
      surfaceId: surface.id,
      withinX,
      withinZ,
      aboveSurface,
      verticalGap: Number(verticalGap.toFixed(4)),
      gap: Number(gap.toFixed(4)),
      tolerance,
      evidence: 'spatial-geometry'
    };
  }

  findFreeSpace(objectId, targetId, { surfaceId, clearance = 0.03, grid = 5, ignore = [] } = {}) {
    const subject=this.interactionRecord(objectId);
    const physical=!!this.physics && (subject?.source==='native' || this.nativeRecord(targetId) ||
      (subject?.manifest.physics && subject.manifest.capabilityLevel!=='visual'));
    const covered=id=>this.physics.hasPlacementColliders?.(id,this.interactionRecord(id))===true;
    if(physical && (!covered(objectId)||!covered(targetId)))return null;
    const snapshot = this.placementSnapshot(objectId,targetId);
    const surface = this.getSupportSurface(targetId, surfaceId, snapshot);
    if (!surface) return null;

    const actual=physical?this.physics.manipulationBounds(objectId,undefined,{syncSceneQueries:true}):null;
    if(physical&&!actual)return null;
    const entry = actual?this.boundsEntry(objectId,actual):snapshot.get(objectId);
    if(!entry||entry.bounds?.geometryAvailable===false)return null;
    const currentRoot = physical?this.point(...this.physics.getPosition(objectId)):this.interactionPosition(objectId);
    const { box: bounds, size } = entry;
    const [halfX,halfZ]=supportLocalHalfSize(surface,size.x/2,size.z/2).map(h=>h+clearance);
    if (surface.size[0] < halfX * 2 || surface.size[1] < halfZ * 2) return null;
    const usableX = Math.max(0, surface.size[0] / 2 - halfX);
    const usableZ = Math.max(0, surface.size[1] / 2 - halfZ);
    const rootToCenterX = currentRoot.x - entry.center.x;
    const rootToCenterZ = currentRoot.z - entry.center.z;
    const rootToBottomY = currentRoot.y - bounds.min.y;
    const candidates = [];

    for (let x = 0; x < grid; x++) {
      for (let z = 0; z < grid; z++) {
        const nx = grid === 1 ? 0 : (x / (grid - 1)) * 2 - 1;
        const nz = grid === 1 ? 0 : (z / (grid - 1)) * 2 - 1;
        const [dx,dz]=supportWorldOffset(surface,nx*usableX,nz*usableZ);
        candidates.push(this.point(
          surface.center.x + dx + rootToCenterX,
          surface.center.y + clearance + rootToBottomY,
          surface.center.z + dz + rootToCenterZ
        ));
      }
    }

    candidates.sort((left, right) => distance2(left,surface.center)-distance2(right,surface.center));
    for (const candidate of candidates) {
      const candidateSnapshot = new Map(snapshot);
      candidateSnapshot.set(objectId, this.translate(entry, currentRoot, candidate));
      const overlaps = this.overlappingIds(objectId, { ignore: [targetId, ...ignore], margin: clearance / 2, snapshot: candidateSnapshot });
      // A live shape query can clear a physical envelope, but not unknown geometry.
      if (physical) {
        if (!overlaps.every(covered)) continue;
        if (this.physics.checkBodyPose(objectId,xyz(candidate),null,{excludeIds:ignore}).clear) return candidate;
      } else if (!overlaps.length) return candidate;
    }
    return null;
  }
}
