import { EventBus } from '../../../foundation/EventBus.js';
import { SimulationSession } from './simulation/SimulationSession.js';
import { ObjectStore } from './ObjectStore.js';
import { readTransform, uniformScaleValue } from './ObjectTransform.js';

// Shared state and clock. No DOM, asset loader, graph nodes or graphics dependency.
export class WorldState {
  constructor({step, afterStep} = {}) {
    this.events = new EventBus();
    this.store = new ObjectStore();
    this.events.on('interaction', ({id,targetId}) => {
      if (id) this.store.invalidate(id);
      if (targetId) this.store.invalidate(targetId);
    });
    this.simulation = new SimulationSession({
      fixedDt:1/60, events:this.events,
      executeStep:(dt,context)=>step ? step(this,dt,context) : this.stepSimulation?.(dt,context),
      afterStep:afterStep ?? null,
      snapshotWorld:()=>this.snapshot(),
      restoreWorld:snapshot=>this.restore(snapshot)
    });
  }
  attachView(plugin) {
    if (this.disposed) throw new Error('WORLD_RUNTIME_DISPOSED');
    return this.store.attachView(plugin);
  }
  // Lightweight hosts publish changes through the store. The full runtime owns
  // its transaction validation, physics synchronization and history.
  applyObjectTransform(id, patch) {
    const record = this.store.get(id);
    const next = { ...record.transform, ...patch };
    const scale = uniformScaleValue(next.scale);
    const {position, quaternion} = next;
    if (!Array.isArray(position) || position.length!==3 || !position.every(Number.isFinite) ||
        !Array.isArray(quaternion) || quaternion.length!==4 || !quaternion.every(Number.isFinite) ||
        Math.abs(Math.hypot(...quaternion)-1)>.001) throw new Error('INVALID_ENTITY_POSE');
    record.transform = {position:[...position], quaternion:[...quaternion], scale:[scale,scale,scale]};
    this.store.invalidate(id);
  }
  snapshot() {
    return this.store.list().map(([id,r])=>({id,assetId:r.assetId,active:r.active!==false,
      transform:readTransform(r),state:structuredClone(r.state ?? {}),
      ...(r.manifest?{manifest:structuredClone(r.manifest)}:{})}));
  }
  restore(rows) {
    const next = structuredClone(rows);
    const ids = new Set();
    for (const {id,transform:t} of next) {
      if (typeof id !== 'string' || !id || ids.has(id) ||
          !Array.isArray(t?.position) || t.position.length!==3 || !t.position.every(Number.isFinite) ||
          !Array.isArray(t.quaternion) || t.quaternion.length!==4 || !t.quaternion.every(Number.isFinite) ||
          Math.abs(Math.hypot(...t.quaternion)-1)>.001 || !Array.isArray(t.scale)) throw new Error('INVALID_ENTITY_POSE');
      uniformScaleValue(t.scale);
      ids.add(id);
    }
    this.store.clear();
    for (const row of next) this.store.add(row.id,row);
  }
  dispose() {
    this.disposed=true;
    this.simulation.pause();
    for (const view of this.store.views ?? []) view.dispose();
    this.store.clear();
  }
}
