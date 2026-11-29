import { sceneError } from './SceneContracts.js';

/** Owns Scene API lifecycle state shared by mutation, jobs and persistence services. */
export function createSceneLifecycle(world) {
  let busy = false;
  let closed = false;
  const isolated = () => Boolean(world.faultCode);
  world.revision ??= 0;

  const assertOpen = () => {
    if (isolated() && !closed) throw sceneError('PROJECT_RUNTIME_QUARANTINED');
    if (closed) throw sceneError('SCENE_CLOSED');
  };
  const assertIdle = () => {
    assertOpen();
    if (busy || world.mutationOwner) throw sceneError('SCENE_BUSY');
  };
  const exclusive = async operation => {
    assertIdle();
    busy = true;
    try {
      return await operation();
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
    getState: () => closed ? 'closed' : isolated() ? 'quarantined' : busy || world.mutationOwner ? 'executing' : 'ready',
    quarantine: () => { if (world.quarantine) world.quarantine(); else world.faultCode = 'PROJECT_RUNTIME_QUARANTINED'; world.revision++; },
    getRevision: () => world.revision,
    incrementRevision: () => { world.revision++; },
    setBusy: value => { busy = value; },
    assertOpen,
    assertIdle,
    exclusive,
    result,
    close() {
      if (closed) return false;
      if (!isolated()) assertIdle();
      closed = true;
      return true;
    }
  };
}
