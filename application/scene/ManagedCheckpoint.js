import * as z from 'zod/v4';
import { assetDigest, canonicalAssetJson } from '../../modules/asset/model/AssetInputContracts.js';
import { checkDocumentSize, exportScenePackage } from './ScenePackage.js';

export const restoreCheckpointKey = Symbol('restoreManagedCheckpoint');
const schemaName = 'agentscape.managed-checkpoint';
const vec = z.tuple([z.number(), z.number(), z.number()]);
const schema = z.strictObject({
  schema:z.literal(schemaName), schemaVersion:z.literal(1), exact:z.literal(false),
  backend:z.string().min(1), clock:z.strictObject({fixedDt:z.number().positive(),tick:z.int().nonnegative(),time:z.number().nonnegative()}),
  bodies:z.array(z.strictObject({id:z.string().min(1),linearVelocity:vec,angularVelocity:vec,sleeping:z.boolean()}).refine(body=>!body.sleeping || [...body.linearVelocity,...body.angularVelocity].every(value=>value===0),'Sleeping bodies must have zero velocity')),
  bundle:z.looseObject({schema:z.literal('agentscape.project-bundle'),schemaVersion:z.literal(1)}), integrity:z.string().regex(/^[a-f0-9]{64}$/)
});
const fail = (code, details) => Object.assign(new Error(code), {code,details});
const digest = data => assetDigest(new TextEncoder().encode(canonicalAssetJson(data)));

// This deliberately conservative checkpoint supports host-independent managed
// worlds with simple bodies. It is not a dump of solver internals.
function dynamicBodies(world) {
  if (world.projectCapabilities?.entities.size || world.currentBehaviorBundle ||
      world.currentPhysicsRequirements || world.timeline?.keyframes?.tracks.length ||
      world.timeline?.snapshot()?.cues?.length || world.timeline?.snapshot()?.sounds?.length) throw fail('CHECKPOINT_UNSUPPORTED_STATE');
  const rows = [];
  if(world.entities.list({source:'native'}).length) throw fail('CHECKPOINT_UNSUPPORTED_STATE',{reason:'native'});
  for (const [id,record] of world.store.entries()) {
    if (record.manifest?.type==='agent' || record.npc || record.active===false ||
        record.state?.heldBy || world.thermal?.has(id)) throw fail('CHECKPOINT_UNSUPPORTED_STATE',{id});
    const entry=world.physics?.entries.get(id);
    if (!entry) continue;
    const state=world.physics.captureObjectState(id);
    if (state.held || state.parts.length || state.root.type==='kinematic') throw fail('CHECKPOINT_UNSUPPORTED_STATE',{id});
    if (state.root.type==='dynamic') rows.push({id,state});
  }
  return rows;
}

export async function exportManagedCheckpoint(world, options) {
  const release = world.freezeWrites();
  try {
    const bodies=dynamicBodies(world).map(({id,state})=>({id,linearVelocity:state.root.motion.linearVelocity,
      angularVelocity:state.root.motion.angularVelocity,sleeping:state.root.motion.sleeping}));
    const payload={schema:schemaName,schemaVersion:1,exact:false,backend:world.physics.backend.identity,
      clock:world.simulation.clock.snapshot(),bodies,bundle:await exportScenePackage(world,options)};
    return schema.parse({...payload,integrity:await digest(payload)});
  } finally { release(); }
}
export async function parseManagedCheckpoint(input) {
  checkDocumentSize(input,100*1024*1024,'DOCUMENT_LIMIT');
  let checked;
  try{ checked=schema.parse(typeof input==='string'?JSON.parse(input):structuredClone(input)); }
  catch(error){throw fail('CHECKPOINT_SCHEMA_INVALID',{issues:error.issues?.map(({code,path})=>({code,path})) || []});}
  const {integrity,...payload}=checked;
  if (await digest(payload)!==integrity) throw fail('CHECKPOINT_INTEGRITY_MISMATCH');
  return checked;
}

// Invoked only by the SDK on a fresh, not-yet-returned managed world.
export function applyManagedCheckpoint(world, checkpoint) {
  if (checkpoint.backend!==world.physics.backend.identity) throw fail('CHECKPOINT_BACKEND_MISMATCH');
  world.simulation.clock.validateSnapshot(checkpoint.clock);
  if(checkpoint.clock.time!==checkpoint.clock.tick*checkpoint.clock.fixedDt) throw fail('CHECKPOINT_CLOCK_MISMATCH');
  const rows=dynamicBodies(world);
  const saved=new Map(checkpoint.bodies.map(body=>[body.id,body]));
  if (saved.size!==checkpoint.bodies.length || saved.size!==rows.length ||
      rows.some(({id})=>!saved.has(id))) throw fail('CHECKPOINT_BODY_MISMATCH');
  for (const {id,state} of rows) {
    const {linearVelocity,angularVelocity,sleeping}=saved.get(id);
    state.root.motion={...state.root.motion,linearVelocity,angularVelocity,sleeping};
    world.physics.restoreObjectState(id,state);
  }
  world.simulation.clock.restore(checkpoint.clock);
}
