import { expanded,containsBox,unionBox,distance2,supportWorldHalfSize } from '../spatial/SpatialValues.js';
import { boundsBox } from '../ObjectTransform.js';

// Broad-phase only: the SpatialSystem remains the source of truth for exact
// ON / INSIDE geometry. Reject only pairs that cannot possibly match.
const mayRestOn = (subjectBox, surface) => {
  const [halfX,halfZ]=supportWorldHalfSize(surface,.05);
  return subjectBox.min.x <= surface.center.x+halfX &&
    subjectBox.max.x >= surface.center.x-halfX &&
    subjectBox.min.z <= surface.center.z+halfZ &&
    subjectBox.max.z >= surface.center.z-halfZ &&
    subjectBox.min.y >= surface.center.y-0.03 &&
    subjectBox.min.y <= surface.center.y+0.12;
};

const intersectsExpanded = (left, right, margin = 0) =>
  left.min.x <= right.max.x + margin && left.max.x >= right.min.x - margin &&
  left.min.y <= right.max.y + margin && left.max.y >= right.min.y - margin &&
  left.min.z <= right.max.z + margin && left.max.z >= right.min.z - margin;

const sameValue = (left, right) => {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => sameValue(value, right[index]));
  }
  const leftKeys = Object.keys(left), rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
};

const sameEdges = (left, right, rebuiltKeys) => {
  if (left.size !== rebuiltKeys.size) return false;
  for (const [key, edge] of left) {
    const other = right.get(key);
    if (!other) return false;
    if (edge === other) continue;
    if (edge.subject !== other.subject || edge.predicate !== other.predicate || edge.object !== other.object) return false;
    const a = edge.meta || {}, b = other.meta || {};
    const aKeys = Object.keys(a), bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length || aKeys.some((name) => !sameValue(a[name], b[name]))) return false;
  }
  return true;
};

export class SceneGraph {
  constructor({ store, spatial, events = null } = {}) {
    this.store = store;
    this.spatial = spatial;
    this.events = events;
    this.edges = new Map();
    this.nearCenters = new Map();
    this.neighbors = new Map();
    this.rebuiltKeys = new Set();
    this.environmentFacts = [];
    this.batchDepth = 0;
    this.batchGeneration = 0;
    this.index = null;
    this.dirtyObjects = new Set();
    this.dirty = true;
  }

  key(subject, predicate, object) { return `${subject}|${predicate}|${object}`; }

  set(subject, predicate, object, meta = {}) {
    const edge = { subject, predicate, object, meta: { ...meta } };
    const key = this.key(subject, predicate, object);
    this.rebuiltKeys.add(key);
    if (predicate === 'NEAR') this.nearCenters.delete(subject);
    this.edges.set(key, edge);
    return edge;
  }

  delete(subject, predicate, object) {
    const key = this.key(subject, predicate, object);
    this.rebuiltKeys.delete(key);
    if (predicate === 'NEAR') this.nearCenters.delete(subject);
    return this.edges.delete(key);
  }
  clear() { this.index = null; this.dirtyObjects.clear(); this.edges.clear(); this.neighbors.clear(); this.nearCenters.clear(); this.rebuiltKeys.clear(); }
  reset() { this.clear(); this.environmentFacts = []; this.dirty = false; this.batchDepth = 0; this.batchGeneration++; }


  setEnvironmentSemantics(environmentId, value = null) {
    this.environmentFacts = environmentSemanticFacts(environmentId, value);
    this.changed();
    return this.environmentFacts.map((fact) => ({ ...fact, meta:{...fact.meta} }));
  }

  removeObject(id) {
    for (const edge of this.edges.values()) {
      if (edge.subject === id || edge.object === id) this.delete(edge.subject, edge.predicate, edge.object);
    }
    this.nearCenters.delete(id);
  }

  list({ subject, predicate, object } = {}, { touching, limit = Infinity } = {}) {
    const result = [];
    for (const edge of this.edges.values()) {
      if ((subject && edge.subject !== subject) || (predicate && edge.predicate !== predicate) ||
          (object && edge.object !== object) || (touching && !touching.has(edge.subject) && !touching.has(edge.object))) continue;
      result.push({ ...edge, meta: { ...edge.meta } });
      if (result.length >= limit) break;
    }
    return result;
  }

  invalidate(id) {
    if (id && this.index) this.dirtyObjects.add(id);
    else { this.index = null; this.dirtyObjects.clear(); }
    this.dirty = true;
  }

  changed() {
    this.invalidate();
    if (this.batchDepth === 0) this.update();
  }

  async batch(operation) {
    const generation = this.batchGeneration;
    this.batchDepth += 1;
    try {
      return await operation();
    } finally {
      if (generation === this.batchGeneration) {
        this.batchDepth -= 1;
        if (this.batchDepth === 0) this.update();
      }
    }
  }

  // update() means callers need a current graph. It may rebuild even inside a batch.
  update(snapshot = null) {
    if (this.dirty) this.rebuild(snapshot);
  }

  rebuild(snapshot = null) {
    const partial = !snapshot && this.index && this.dirtyObjects.size > 0 &&
      [...this.dirtyObjects].every(id => this.index.cells.has(id) && this.store.has(id) && this.store.get(id).active !== false);
    const previous = new Map();
    for (const key of this.rebuiltKeys) {
      const edge = this.edges.get(key);
      if (partial && !this.dirtyObjects.has(edge.subject) && !this.dirtyObjects.has(edge.object)) continue;
      previous.set(key, edge);
      this.rebuiltKeys.delete(key);
      this.edges.delete(key);
    }
    if (!partial) for (const fact of this.environmentFacts) this.set(fact.subject, fact.predicate, fact.object, fact.meta);
    const records = partial ? [...this.dirtyObjects].map(id => [id,this.store.get(id)]) : this.store.list().filter(([, record]) => record.active !== false);
    const spatialSnapshot = partial ? this.index.spatialSnapshot : snapshot || this.spatial.snapshot();
    const { surfaces, containmentBounds, relationBounds, relationGrid, cells, overflow } = partial ? this.index : {
      surfaces:new Map(), containmentBounds:new Map(), relationBounds:new Map(), relationGrid:new Map(), cells:new Map(), overflow:new Set()
    };

    // Keep the expensive exact geometry checks out of unrelated pairs. A target
    // can expose surfaces/receptacles outside its visual bounds, so index those
    // world-space regions as well as the object bounds.
    const cellSize = 4;
    const cellKey = (x, y, z) => `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)},${Math.floor(z / cellSize)}`;

    // Large or very distant bounds fall back to exact candidate filtering.
    // A fixed cell budget prevents volume and unsafe integer loops from
    // turning a valid world-scale asset into an unbounded allocation.
    const cellBudget = 4096;
    const gridRange = (box, margin = 0, budget = cellBudget) => {
      const minX = Math.floor((box.min.x-margin)/cellSize), maxX = Math.floor((box.max.x+margin)/cellSize);
      const minY = Math.floor((box.min.y-margin)/cellSize), maxY = Math.floor((box.max.y+margin)/cellSize);
      const minZ = Math.floor((box.min.z-margin)/cellSize), maxZ = Math.floor((box.max.z+margin)/cellSize);
      if (maxX < minX || maxY < minY || maxZ < minZ) return [];
      const range = [minX,minY,minZ,maxX,maxY,maxZ];
      const count = (maxX-minX+1)*(maxY-minY+1)*(maxZ-minZ+1);
      return count <= budget && range.every(Number.isSafeInteger) ? range : null;
    };
    const addRelationBound = (id, box) => {
      if (!box) return;
      const bounds = relationBounds.get(id) || [];
      if (bounds.includes(box)) return;
      bounds.push(box);
      relationBounds.set(id, bounds);
      if (overflow.has(id)) return;
      const range = gridRange(box, 0, cellBudget - cells.get(id).size);
      if (!range) { overflow.add(id); return; }
      const [minX,minY,minZ,maxX,maxY,maxZ] = range;
      for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) for (let z = minZ; z <= maxZ; z++) {
        const key = `${x},${y},${z}`;
        let bucket = relationGrid.get(key);
        if (!bucket) relationGrid.set(key, bucket = new Set());
        bucket.add(id);
        cells.get(id).add(key);
      }
    };

    for (const [id, record] of records) {
      if (partial) {
        spatialSnapshot.set(id,this.spatial.snapshotObject(id));
        for (const key of cells.get(id)) {
          const bucket = relationGrid.get(key);
          bucket.delete(id);
          if (!bucket.size) relationGrid.delete(key);
        }
        relationBounds.delete(id);
        overflow.delete(id);
      }
      cells.set(id,new Set());
      surfaces.set(id, (record.manifest.surfaces || [])
        .map((surface) => this.spatial.getSupportSurface(id, surface.id, spatialSnapshot))
        .filter(Boolean));
      const receptacles=record.manifest.receptacles||[];
      const zones=receptacles.length
        ? receptacles.map((entry)=>this.spatial.getReceptacle(id,entry.id,spatialSnapshot)?.box)
        : [spatialSnapshot.get(id).box];
      containmentBounds.set(id,zones.filter(Boolean).map((box)=>expanded(box,.02)));
      addRelationBound(id, spatialSnapshot.get(id).box);
      for (const surface of surfaces.get(id)) {
        const [halfX,halfZ]=supportWorldHalfSize(surface);
        addRelationBound(id, boundsBox(
          [surface.center.x-halfX,surface.center.y-.12,surface.center.z-halfZ],
          [surface.center.x+halfX,surface.center.y+.12,surface.center.z+halfZ]
        ));
      }
      for (const box of zones) if (box) addRelationBound(id, box);
    }

    const deriveDirected = (subjectId, subject, targetId, target) => {
      for (const support of surfaces.get(targetId)) {
        if (!mayRestOn(subject.box,support)) continue;
        const status = this.spatial.supportGeometry(subjectId,targetId,{surfaceId:support.id,snapshot:spatialSnapshot});
        if (status.supported) {
          const meta = { surfaceId:support.id, gap:Number(status.gap.toFixed(3)), evidence:'spatial-geometry' };
          this.set(subjectId, 'ON', targetId, meta);
          this.set(targetId, 'SUPPORTS', subjectId, meta);
        }
      }
      if (containmentBounds.get(targetId).some((box)=>containsBox(box,subject.box))) {
        const containment = this.spatial.containmentGeometry(subjectId,targetId,{snapshot:spatialSnapshot});
        if (containment.inside) {
          const meta = { ...(containment.receptacleId ? { receptacleId:containment.receptacleId } : {}), evidence:'spatial-geometry' };
          this.set(subjectId, 'INSIDE', targetId, meta);
          this.set(targetId, 'CONTAINS', subjectId, meta);
        }
      }
    };

    const candidates = new Set();
    let nearChanged = false;
    const centers = partial ? this.nearCenters : new Map();
    const moved = new Set();
    for (const [id] of records) {
      const center = spatialSnapshot.get(id).center;
      const previousCenter = this.nearCenters.get(id);
      if (!previousCenter || distance2(previousCenter,center)!==0) moved.add(id);
      centers.set(id, moved.has(id) ? {x:center.x,y:center.y,z:center.z} : previousCenter);
    }
    if (!partial) for (const id of this.neighbors.keys()) {
      if (!centers.has(id)) moved.add(id);
    }
    for (const id of moved) {
      const a = spatialSnapshot.get(id);
      const oldNeighbors = this.neighbors.get(id) || new Set();
      if (!centers.has(id)) {
        for (const other of oldNeighbors) {
          this.edges.delete(this.key(id, 'NEAR', other));
          this.edges.delete(this.key(other, 'NEAR', id));
          this.neighbors.get(other)?.delete(id);
          nearChanged = true;
        }
        this.neighbors.delete(id);
        continue;
      }
      this.neighbors.set(id, oldNeighbors);
      const { x, y, z } = a.center;
      const neighbors = new Set();
      for (const dx of [-2, 0, 2]) for (const dy of [-2, 0, 2]) for (const dz of [-2, 0, 2]) {
        const bucket = relationGrid.get(cellKey(x + dx, y + dy, z + dz));
        if (bucket) for (const otherId of bucket) {
          if (!moved.has(otherId) || id < otherId) neighbors.add(otherId);
        }
      }
      for (const other of overflow) {
        if (!moved.has(other) || id < other) neighbors.add(other);
      }
      for (const other of oldNeighbors) {
        if (!moved.has(other) || id < other) neighbors.add(other);
      }
      for (const other of neighbors) {
        if (!centers.has(other)) continue;
        const b=spatialSnapshot.get(other).center;
        const distance = a.center.distanceTo?.(b) ?? Math.sqrt(distance2(a.center,b));
        const forward = this.key(id, 'NEAR', other);
        const reverse = this.key(other, 'NEAR', id);
        if (!Number.isFinite(distance) || distance > 2) {
          if (!oldNeighbors.delete(other)) continue;
          this.neighbors.get(other)?.delete(id);
          this.edges.delete(forward);
          this.edges.delete(reverse);
        } else {
          const rounded = Number(distance.toFixed(3));
          if (this.edges.get(forward)?.meta.distance === rounded && this.edges.get(reverse)?.meta.distance === rounded) continue;
          oldNeighbors.add(other);
          if (!this.neighbors.has(other)) this.neighbors.set(other, new Set());
          this.neighbors.get(other).add(id);
          this.edges.set(forward, {subject:id, predicate:'NEAR', object:other, meta:{distance:rounded}});
          this.edges.set(reverse, {subject:other, predicate:'NEAR', object:id, meta:{distance:rounded}});
        }
        nearChanged = true;
      }
    }
    for (const [id] of records) {
      const a = spatialSnapshot.get(id);
      const seenTargets = new Set();
      const box = partial ? relationBounds.get(id).reduce(unionBox,a.box) : a.box;
      const range = gridRange(box, 0.12);
      const considerTarget = (targetId) => {
        if (targetId === id || seenTargets.has(targetId)) return;
        seenTargets.add(targetId);
        if (relationBounds.get(targetId)?.some((bound) => intersectsExpanded(box, bound, 0.12))) {
          const pair = id < targetId ? `${id}\0${targetId}` : `${targetId}\0${id}`;
          candidates.add(pair);
        }
      };
      if (!range) {
        for (const targetId of relationBounds.keys()) considerTarget(targetId);
      } else {
        const [minX,minY,minZ,maxX,maxY,maxZ] = range;
        for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) for (let z = minZ; z <= maxZ; z++) {
          for (const targetId of relationGrid.get(`${x},${y},${z}`) || []) considerTarget(targetId);
        }
        for (const targetId of overflow) considerTarget(targetId);
      }
    }
    for (const pair of candidates) {
      const [id, otherId] = pair.split('\0');
      const a = spatialSnapshot.get(id), b = spatialSnapshot.get(otherId);
      deriveDirected(id, a, otherId, b);
      deriveDirected(otherId, b, id, a);
    }

    this.index = {spatialSnapshot,surfaces,containmentBounds,relationBounds,relationGrid,cells,overflow};
    const changedKeys = partial ? new Set([...this.rebuiltKeys].filter(key => {
      const edge = this.edges.get(key);
      return this.dirtyObjects.has(edge.subject) || this.dirtyObjects.has(edge.object);
    })) : this.rebuiltKeys;
    this.dirtyObjects.clear();
    this.nearCenters = centers;

    this.dirty = false;
    if (nearChanged || !sameEdges(previous, this.edges, changedKeys)) this.events?.emit('sceneGraph.updated', { edges: this.edges.size });
  }

  describe(id) {
    return {
      outgoing: this.list({ subject: id }),
      incoming: this.list({ object: id })
    };
  }
}

const semanticKey = (label) => encodeURIComponent(String(label).trim().toLocaleLowerCase());
const instanceKey = (id) => encodeURIComponent(String(id).trim());
const finiteVec3 = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

function semanticPayload(value) {
  if (Array.isArray(value)) return { categories:value, instances:[], granularity:'category', sourceKind:'category-list', provenance:null };
  if ([1,2].includes(value?.schemaVersion) && Array.isArray(value.categories) && Array.isArray(value.instances)) {
    return {
      categories:value.categories, instances:value.instances,
      granularity:value.instances.length ? 'instance' : 'category',
      sourceKind:`runtime-semantics-v${value.schemaVersion}`,
      schemaVersion:value.schemaVersion,
      provenance:value.provenance && typeof value.provenance==='object' ? structuredClone(value.provenance) : null
    };
  }
  return { categories:[], instances:[], granularity:'none', sourceKind:value == null ? 'none' : 'unsupported', provenance:null };
}

function environmentSemanticFacts(environmentId, value) {
  const {categories,instances,granularity,sourceKind,provenance}=semanticPayload(value);
  const subject=`environment:${String(environmentId || 'environment')}`;
  const seenCategories=new Set();
  const facts=[];
  const addCategory=(rawLabel) => {
    if (typeof rawLabel !== 'string') return null;
    const label=rawLabel.trim();
    if (!label) return null;
    const key=label.toLocaleLowerCase();
    const categoryId=`semantic-category:${semanticKey(label)}`;
    if (!seenCategories.has(key)) {
      seenCategories.add(key);
      facts.push({
        subject,predicate:'HAS_CATEGORY',object:categoryId,
        meta:{label,granularity,sourceKind,...(provenance?{provenance:structuredClone(provenance)}:{})}
      });
    }
    return categoryId;
  };
  for (const item of categories) addCategory(item);

  const seenInstances=new Set();
  for (const item of instances) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const id=typeof item.id === 'string' ? item.id.trim() : '';
    const label=typeof item.label === 'string' ? item.label.trim() : '';
    if (!id || !label) continue;
    let spatialMeta=null;
    if (finiteVec3(item.center) && finiteVec3(item.bbox?.min) && finiteVec3(item.bbox?.max)) {
      spatialMeta={center:[...item.center],bbox:{min:[...item.bbox.min],max:[...item.bbox.max]}};
    } else if (item.localization?.kind==='point-scale' && finiteVec3(item.localization.center) && Number.isFinite(item.localization.scale) && item.localization.scale>0) {
      spatialMeta={localization:structuredClone(item.localization)};
    } else continue;
    const instanceId=`semantic-instance:${instanceKey(id)}`;
    if (seenInstances.has(instanceId)) continue;
    seenInstances.add(instanceId);
    const categoryId=addCategory(label);
    const meta={
      id,label,...spatialMeta,
      ...(Number.isFinite(item.confidence)?{confidence:item.confidence}:{}),
      ...(item.evidence && typeof item.evidence==='object'?{evidence:structuredClone(item.evidence)}:{}),
      sourceKind,...(provenance?{provenance:structuredClone(provenance)}:{})
    };
    facts.push({subject,predicate:'HAS_INSTANCE',object:instanceId,meta});
    facts.push({subject:instanceId,predicate:'INSTANCE_OF',object:categoryId,meta:{label,sourceKind}});
  }
  return facts;
}
