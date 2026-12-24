import { advanceWorldRevision } from '../../modules/world/runtime/WorldRevisions.js';
import { sceneError } from './SceneContracts.js';

/** Owns Scene API lifecycle state shared by mutation, jobs and persistence services. */
export function createSceneLifecycle(world) {
  let busy = false;
  let closed = false;
  const isolated = () => Boolean(world.faultCode);
  const unavailable = () => closed || Boolean(world.disposed);
  world.revision ??= 0;

  const assertOpen = () => {
    if (unavailable()) throw sceneError('SCENE_CLOSED');
    if (isolated()) throw sceneError('PROJECT_RUNTIME_QUARANTINED');
  };
  const assertIdle = () => {
    assertOpen();
    if (busy || world.mutationOwner) throw sceneError('SCENE_BUSY');
  };
  const exclusive = async operation => {
    assertIdle();
    busy = true;
    try {
      const value = await operation();
      assertOpen();
      return value;
    } finally {
      busy = false;
    }
  };
  const result = (operation, value, extra = {}) => ({
    schema: 'agentscape.scene-result',
    schemaVersion: 1,
    operation,
    status: 'succeeded',
    revision:world.revision,
    admission: null,
    verification: { status: 'not-requested', evidence: null },
    diagnostics: [],
    value,
    ...extra
  });

  return {
    getState: () => unavailable() ? 'closed' : isolated() ? 'quarantined' : busy || world.mutationOwner ? 'executing' : 'ready',
    quarantine: () => {
      if (unavailable() || isolated()) return;
      advanceWorldRevision(world);
      if (world.quarantine) world.quarantine(); else world.faultCode = 'PROJECT_RUNTIME_QUARANTINED';
    },
    getRevision: () => world.revision,
    incrementRevision: () => { advanceWorldRevision(world); },
    setBusy: value => { busy = value; },
    assertOpen,
    assertIdle,
    exclusive,
    result,
    close() {
      if (closed) return false;
      if (!world.disposed && !isolated()) assertIdle();
      closed = true;
      return true;
    }
  };
}
