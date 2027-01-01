import {runHomeEpisode} from './HomeEpisode.js';

// Historical hints only. A host-owned vocabulary makes the projection closed: arbitrary
// browser text, action handles, credentials, coordinates and model prose cannot be saved.
const recordTypes = {
  seen:{max:32, fields:['label','episode','revision','landmark']},
  visited:{max:16, fields:['label','episode','revision']},
  completed:{max:16, fields:['goal','episode','steps']},
};
const instances = new WeakMap();
const uint = n => Number.isSafeInteger(n) && n >= 0;
const invalid = () => { throw new TypeError('HOME_MEMORY_INVALID'); };
const keys = (o, ks) => o && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).length === ks.length && ks.every(k => Object.hasOwn(o,k));
const scopeId = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(s);
function vocabulary(values = []) {
  if (!Array.isArray(values) || values.length > 256 || values.some(s =>
    typeof s !== 'string' || !s || s !== s.trim() || s.length > 80 || /[\u0000-\u001f\u007f]/u.test(s))) invalid();
  return new Set(values);
}

export function exportHomeMemory(memory) {
  const state = instances.get(memory);
  if (!state) invalid();
  return structuredClone(state.data);
}

export function createHomeMemory({worldId,actorId,labels,landmarks,goals}, snapshot) {
  if (!scopeId(worldId) || !scopeId(actorId)) invalid();
  const allow = {seen:vocabulary(labels),visited:vocabulary(landmarks),completed:vocabulary(goals)};
  const data = {version:1,worldId,actorId,episode:0,seen:[],visited:[],completed:[]};
  if (snapshot !== undefined) {
    if (!keys(snapshot,Object.keys(data)) || snapshot.version !== 1 || snapshot.worldId !== worldId ||
        snapshot.actorId !== actorId || !uint(snapshot.episode)) invalid();
    data.episode = snapshot.episode;
    for (const [kind,{max,fields}] of Object.entries(recordTypes)) {
      const list = snapshot[kind], seen = new Set(), goal = kind === 'completed';
      if (!Array.isArray(list) || list.length > max) invalid();
      for (const r of list) {
        if (!keys(r,fields) || !uint(r.episode) || r.episode < 1 || r.episode > data.episode ||
            (goal ? !uint(r.steps) || r.steps > 128 : !uint(r.revision)) ||
            (kind === 'seen' && r.landmark !== null && !allow.visited.has(r.landmark))) invalid();
        const name = goal ? r.goal : r.label;
        if (!allow[kind].has(name) || seen.has(name)) invalid();
        seen.add(name);
        data[kind].push({...r});
      }
    }
  }
  const memory = Object.freeze({snapshot:() => exportHomeMemory(memory)});
  instances.set(memory,{data,allow,busy:false});
  return memory;
}

function record(state, kind, name, stamp) {
  if (!state.allow[kind].has(name)) return;
  const key = kind === 'completed' ? 'goal' : 'label';
  const records = state.data[kind];
  const i = records.findIndex(r => r[key] === name);
  if (i !== -1) records.splice(i,1);
  records.push({[key]:name,episode:state.data.episode,...stamp});
  if (records.length > recordTypes[kind].max) records.shift();
}

/** Opt-in wrapper, bound by the trusted host to one actor, world and independent judge.
 * Only the original loop can authorize actions and establish GOAL_VERIFIED.
 */
export async function runRememberedHomeEpisode(memory, goalKey, config) {
  const state = instances.get(memory);
  if (!state || !state.allow.completed.has(goalKey) || typeof config?.decide !== 'function' ||
      typeof config.act !== 'function' || !Number.isSafeInteger(state.data.episode + 1)) invalid();
  if (state.busy) throw new Error('HOME_MEMORY_BUSY');
  state.busy = true;
  state.data.episode++;
  try {
    const decide=ctx=>{
      const {objects,exploration,revision} = ctx.observation;
      const here = state.allow.visited.has(exploration?.here) ? exploration.here : null;
      if (here !== null) record(state,'visited',here,{revision});
      for (const obj of objects ?? []) record(state,'seen',obj?.label,{landmark:here,revision});
      const {seen,visited,completed} = memory.snapshot();
      return config.decide({...ctx,memory:{seen,visited,completed}});
    };
    const result=await runHomeEpisode({...config,decide:Object.assign(decide,{homeDecisionProtocol:config.decide.homeDecisionProtocol}),act:async ctx => {
      const receipt = await config.act(ctx);
      if (!ctx.signal.aborted && receipt?.status === 'applied' && ctx.action.verb === 'navigate') {
        record(state,'visited',ctx.action.targetLabel,{revision:ctx.expectedRevision});
      }
      return receipt;
    }});
    if (result.code === 'GOAL_VERIFIED' && result.verification.passed === true) {
      record(state,'completed',goalKey,{steps:result.steps});
    }
    return result;
  } finally { state.busy = false; }
}
