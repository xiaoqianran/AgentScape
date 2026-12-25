import {ownerSnapshotFile} from './OwnerSnapshotFile.mjs';

const bindingKeys = ['roomId','workspaceId','adapterId','modelId'];
const selectionKeys = ['adapterId','modelId'];
const exact = (o,keys) => o !== null && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o,k));
const id = s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u.test(s);
const selection = o => typeof o.adapterId === 'string' && /^[a-z][a-z0-9-]{0,63}$/u.test(o.adapterId) &&
  typeof o.modelId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/u.test(o.modelId);
// Fields are host-provided public identifiers, never provider configuration or credentials.
const binding = o => id(o.roomId) && id(o.workspaceId) && selection(o);
const fail = code => {throw Object.assign(new Error(code),{code});};

// One trusted host binding/writer per world + actor. A record is a description,
// not an account, grant, running workspace, or adapter registry.
export function bindHomeResident({directory,worldId,actorId,principal,signal}) {
  if (!principal || typeof principal !== 'object' || (signal !== undefined && !(signal instanceof AbortSignal)))
    fail('HOME_RESIDENT_BAD_CONFIG');
  const file = ownerSnapshotFile(directory,{kind:'home-resident',worldId,actorId,maxBytes:2048});
  const scope = {version:1,worldId,actorId,residentId:actorId};
  let busy = false;
  const check = caller => {if (caller !== principal || signal?.aborted) fail('HOME_RESIDENT_FORBIDDEN');};
  async function withRecord(caller,fn) {
    check(caller);
    if (busy) fail('HOME_RESIDENT_BUSY');
    busy = true;
    try {
      const state = await file.read();
      check(caller);
      if (state !== undefined && (!exact(state,[...Object.keys(scope),...bindingKeys]) ||
          Object.entries(scope).some(([k,v])=>state[k] !== v) || !binding(state)))
        fail('HOME_RESIDENT_BAD_SNAPSHOT');
      return await fn(state);
    } finally {busy = false;}
  }
  async function write(state) {await file.write(state); return state;}
  const requireState = state => state ?? fail('HOME_RESIDENT_MISSING');
  return Object.freeze({
    read: caller => withRecord(caller,requireState),
    open: (caller,defaults) => withRecord(caller,state=>{
      if (!exact(defaults,bindingKeys) || !binding(defaults)) fail('HOME_RESIDENT_BAD_CONFIG');
      if (state && (state.roomId !== defaults.roomId || state.workspaceId !== defaults.workspaceId))
        fail('HOME_RESIDENT_BINDING_CHANGED');
      return state ?? write({...scope, ...defaults});
    }),
    select: (caller,next) => withRecord(caller,state=>{
      requireState(state);
      if (!exact(next,selectionKeys) || !selection(next)) fail('HOME_RESIDENT_BAD_SELECTION');
      return state.adapterId === next.adapterId && state.modelId === next.modelId ? state : write({...state,...next});
    }),
  });
}
