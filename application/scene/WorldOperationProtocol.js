import * as z from 'zod/v4';
import { modelSchema, operations, applySchema, sceneInteractionSchema, sceneAcceptanceCheckSchema, transformTransactionParams } from './SceneContracts.js';

import { commerceCommandSchema } from '../../modules/commerce/CommerceSystem.js';
import { npcCommandSchema } from '../../modules/world/runtime/WorldNpcSystem.js';
import { sceneRevisionInputSchema } from './SceneRevisionContract.js';
import { navigationInput, physicsInspectInput } from './SceneControlContracts.js';

const commerceStatusInput = commerceCommandSchema.options.find(schema => schema.shape.operation.value === 'status').omit({operation:true});
const commerceWriteInput = z.discriminatedUnion('operation',commerceCommandSchema.options.filter(schema => schema.shape.operation.value !== 'status'));
const npcStepInput = npcCommandSchema.options.find(schema => schema.shape.operation.value === 'step').omit({ operation: true });
const empty = z.strictObject({});
const uuid = z.uuid();
const revision = z.int().nonnegative();
export const worldOperationInputs = {
  job: z.strictObject({ jobId: z.string().regex(/^job_[a-f0-9-]+$/) }),
  sceneSave: z.strictObject({ format: z.enum(['inline', 'world-file']).default('inline') }),
  restore: z.strictObject({ saveId: uuid }),
  assetList: z.strictObject({ offset: z.int().min(0).max(128).default(0), limit: z.int().min(1).max(20).default(20) }),
  assetInspect: z.strictObject({ assetId: z.string().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/) })
};
export const worldOperationRequestSchema = z.strictObject({
  version: z.literal(1), operation: z.string().min(1).max(64),
  params: z.record(z.string(), z.unknown()),
  worldSessionId: uuid.optional(), requestId: uuid.optional(), expectedRevision: revision.optional()
});

// Translate names, not behavior. An adapter must invoke the SAME authenticated,
// profile-filtered tool with its original schema, cancellation and session scope.
const edit = (input, make) => ({
  input, tool: 'scene_apply', mode: 'edit', requestId: true, revision: true, args: params => ({ operations: [make(params)] })
});
const read = (input, tool, args = params => params) => ({ input, tool, mode: 'read', args });
const history = operation => ({
  ...read(empty, 'scene_history', () => ({ operation })),
  mode: operation === 'status' ? 'read' : 'history',
  requestId: operation !== 'status', revision: operation !== 'status'
});
const transformFields=operations.options.find(schema=>schema.shape.type.value==='setTransform').shape.transform.shape;
export const patchTransformParams=z.strictObject({
  id:modelSchema.shape.id,
  changes:z.strictObject({
    position:transformFields.position.unwrap().optional(),
    quaternion:transformFields.quaternion.unwrap().optional(),
    scale:transformFields.scale.unwrap().optional()
  }).refine(value=>Object.keys(value).length>0,'Specify a transform change')
});
const shapeOf = type => operations.options.find(schema => schema.shape.type.value === type).omit({ type: true });
const catalog = new Map(Object.entries({
  'object.create': edit(modelSchema, model => ({ type: 'add', model })),
  'object.setTransform': edit(shapeOf('setTransform'), params => ({ type: 'setTransform', ...params })),
  'object.patchTransform': { ...read(patchTransformParams,'scene_patch_transform'),mode:'edit',
    session:'required', requestId:true, revision:true, revisionRequired:true },
  'object.remove': edit(shapeOf('remove'), params => ({ type: 'remove', ...params })),
  'scene.batch': { ...read(applySchema.pick({ operations: true }), 'scene_apply'), mode: 'edit', requestId: true, revision: true },
  'scene.transformTransaction': { ...read(transformTransactionParams, 'scene_transform_transaction'),
    mode:'transaction', session:'required', requestId:true, revision:true, revisionRequired:true },
  'history.status': history('status'),
  'history.undo': history('undo'),
  'history.redo': history('redo'),
  'object.inspect': read(z.strictObject({ id: z.string().min(1).max(256), actor: modelSchema.shape.id.optional() }), 'scene_observe',
    ({ id, ...context }) => ({ target: id, ...context })),
  'query.objects': read(z.strictObject({
    offset: z.int().min(0).max(1000000).default(0), limit: z.int().min(1).max(1000).default(50)
  }), 'scene_observe'),
  'world.list': { ...read(empty, 'session_status'), session: 'none' },
  'world.status': { ...read(empty, 'session_status'), session: 'required' },
  'world.revisions': { ...read(sceneRevisionInputSchema, 'scene_revision_read'), session: 'required' },
  'world.create': { input: empty, tool: 'session_create', mode: 'lifecycle', session: 'none', optionalRequestId: true, args: () => ({}) },
  'world.close': { input: empty, tool: 'session_close', mode: 'lifecycle', session: 'required', args: () => ({}) },
  'world.save': { ...read(empty, 'world_save'), mode: 'persistence', session: 'required' },
  'world.restore': { ...read(worldOperationInputs.restore, 'world_restore'), mode: 'persistence', session: 'none', requestId: true },
  'scene.verify': read(z.strictObject({
    criteria: z.array(sceneAcceptanceCheckSchema).min(1).max(32), snapshot:z.enum(['inspect','visual']).optional()
  }), 'scene_verify'),
  'scene.save': { ...read(worldOperationInputs.sceneSave, 'scene_save'), mode: 'export' },
  'scene.interact': { ...read(z.strictObject({ interaction: sceneInteractionSchema }), 'scene_interact'), mode: 'action', requestId: true, revision: true },
  'physics.inspect': { ...read(physicsInspectInput, 'scene_physics_inspect'), session: 'required' },
  'navigation.preview': { ...read(navigationInput, 'scene_navigation_preview'), session: 'required' },
  'navigation.diagnose': { ...read(navigationInput, 'scene_navigation'), session: 'required' },
  'navigation.move': {
    ...read(navigationInput, 'scene_interact', params => ({ interaction: { action: 'navigate', ...params } })),
    mode: 'action', session: 'required', requestId: true, revision: true, revisionRequired: true
  },
  'simulation.step': {
    ...read(npcStepInput, 'scene_npc', params => ({ request: { operation: 'step', ...params } })),
    mode: 'simulation', session: 'required', requestId: true, revision: true
  },
  'commerce.status': { ...read(commerceStatusInput,'scene_commerce',params=>({request:{operation:'status',...params}})),
    session:'required' },
  'commerce.mutate': { ...read(commerceWriteInput,'scene_commerce',request=>({request})),
    mode:'commerce',session:'required',requestId:true,revision:true },
  'task.status': read(worldOperationInputs.job, 'scene_job'),
  'task.cancel': { ...read(worldOperationInputs.job, 'scene_cancel'), mode: 'action' },
  'asset.list': { ...read(worldOperationInputs.assetList, 'asset_list'), session: 'none' },
  'asset.inspect': { ...read(worldOperationInputs.assetInspect, 'asset_inspect'), session: 'none' }
}));

export function listWorldOperations(isAvailable = () => true) {
  return Array.from(catalog, ([name, entry]) => isAvailable(entry.tool) ? {
    name, mode: entry.mode, inputSchema: z.toJSONSchema(entry.input, { io: 'input' }),
    worldSessionId: entry.session ?? 'optional', requestId: entry.requestId ? 'required' : 'unsupported',
    supportsExpectedRevision: Boolean(entry.revision), ...(entry.optionalRequestId && { supportsOptionalRequestId:true }), ...(entry.revisionRequired && { requiresExpectedRevision:true })
  } : null).filter(Boolean);
}

const safeCode = code => {
  if (code === 'invalid_input') return 'INVALID_ARGUMENTS';
  if (code === 'invalid_skill_schema') return 'INVALID_TOOL_SCHEMA';
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(code) ? code : undefined;
};

/** Local SDK hot paths deliberately do not invoke this wire protocol. */
export async function dispatchWorldOperation(raw, invoke) {
  const parsed = worldOperationRequestSchema.safeParse(raw);
  const operation = parsed.success ? parsed.data.operation : null;
  const base = { version: 1, operation,
    ...(parsed.success && parsed.data.requestId && { requestId: parsed.data.requestId }),
    ...(parsed.success && parsed.data.worldSessionId && { worldSessionId: parsed.data.worldSessionId })
  };
  const fail = code => ({ ...base, ok: false, error: { code } });
  if (!parsed.success) return fail('INVALID_ARGUMENTS');
  const { params, worldSessionId, requestId, expectedRevision } = parsed.data;
  const entry = catalog.get(operation);
  if (!entry) return fail('UNKNOWN_OPERATION');
  const input = entry.input.safeParse(params);
  if (!input.success) {
    // Return only schema-owned field names and numeric array indexes, never
    // arbitrary dictionary keys, input values, or validator messages.
    const fields = new Set();
    const collect = value => {
      if (!value || typeof value !== 'object') return;
      for (const key of Object.keys(value.properties ?? {})) fields.add(key);
      for (const item of Object.values(value)) collect(item);
    };
    collect(z.toJSONSchema(entry.input,{io:'input'}));
    return { ...base, ok:false, error:{code:'INVALID_ARGUMENTS',
      issues:input.error.issues.slice(0,16).map(issue=>({
        code:issue.code, path:issue.path.slice(0,12).map(key=>
          typeof key==='number' ? key : fields.has(key) ? key : '*')
      }))} };
  }
  if (entry.session === 'none' && worldSessionId !== undefined) return fail('WORLD_SESSION_UNSUPPORTED');
  if (entry.session === 'required' && !worldSessionId) return fail('WORLD_SESSION_REQUIRED');
  if (entry.requestId && !requestId) return fail('REQUEST_ID_REQUIRED');
  if (!entry.requestId && !entry.optionalRequestId && requestId) return fail('REQUEST_ID_UNSUPPORTED');
  if (!entry.revision && expectedRevision !== undefined) return fail('EXPECTED_REVISION_UNSUPPORTED');
  if (entry.revisionRequired && expectedRevision === undefined) return fail('REVISION_REQUIRED');

  const args = entry.args(input.data);
  if (worldSessionId) args.worldSessionId = worldSessionId;
  if (requestId) args.requestId = requestId;
  if (expectedRevision !== undefined) args.expectedRevision = expectedRevision;
  try {
    const data = await invoke(entry.tool, args);
    if (!data || typeof data !== 'object') return fail('INVALID_OPERATION_RESULT');
    // A job's own outcome is nested. Do not derive verification from HTTP success,
    // a queued action, the final status alone, or a cancellation request.
    const evidence = entry.tool === 'scene_job' ? data.result ?? {} : data;
    // Reading a failed task (or asking to cancel an already terminal task)
    // is a successful control request, not a success receipt for that task.
    // Require the actual matching job response; transport/domain failures
    // have no such job receipt and keep their existing error semantics.
    const jobControl = entry.tool === 'scene_job' || entry.tool === 'scene_cancel';
    const jobReceipt = jobControl && data.id === args.jobId &&
      ['running', 'succeeded', 'failed', 'cancelled', 'quarantined'].includes(data.status) &&
      (entry.tool === 'scene_job' ? Object.hasOwn(data, 'result') : typeof data.cancellationRequested === 'boolean');
    const failed = (!jobReceipt && ['failed', 'cancelled', 'quarantined'].includes(data.status)) ||
      data.state === 'failed' || data.state === 'quarantined' || data.rolledBack === true || data.success === false;
    if (jobControl && !jobReceipt && !failed) return fail('INVALID_OPERATION_RESULT');
    const code = safeCode(evidence.diagnostics?.[0]?.code) ?? safeCode(data.code) ?? safeCode(data.error?.code) ??
      safeCode(data.reason) ?? (data.status === 'cancelled' ? 'ACTION_CANCELLED' : 'OPERATION_FAILED');
    if (entry.mode === 'edit' && !failed && (data.schema !== 'agentscape.scene-result' ||
      data.operation !== 'apply' || data.status !== 'succeeded')) return fail('INVALID_OPERATION_RESULT');
    if (entry.mode === 'transaction' && !failed && (data.schema !== 'agentscape.scene-result' ||
      data.operation !== 'transformTransaction' || data.status !== 'succeeded' ||
      data.appliedCount !== input.data.transforms.length || !['committed','none'].includes(data.mutation))) return fail('INVALID_OPERATION_RESULT');
    if (entry.tool === 'scene_interact' && !failed &&
      (!/^job_[a-f0-9-]+$/.test(data.id) || data.status !== 'running' || data.verification != null))
      return fail('INVALID_OPERATION_RESULT');
    if (operation === 'simulation.step' && !failed && (data.schema !== 'agentscape.scene-result' ||
      data.operation !== 'npc.step' || data.status !== 'succeeded' ||
      !Number.isSafeInteger(data.value?.advanced) || data.value.advanced < 0 ||
      data.value.advanced > input.data.steps)) return fail('INVALID_OPERATION_RESULT');
    if (entry.tool === 'scene_commerce' && !failed && (data.schema !== 'agentscape.scene-result' ||
      data.operation !== 'commerce.'+args.request.operation || data.status !== 'succeeded' || !data.value || typeof data.value !== 'object'))
      return fail('INVALID_OPERATION_RESULT');
    return {
      ...base, ok: !failed, data, ...(failed && { error: { code } }),
      ...(Number.isSafeInteger(evidence.revision) && evidence.revision >= 0 && { revision: evidence.revision }),
      ...(evidence.mutation && { mutation: evidence.mutation }),
      ...(evidence.verification && { verification: evidence.verification })
    };
  } catch (error) {
    return fail(error instanceof z.ZodError ? 'INVALID_ARGUMENTS' : safeCode(error?.code) ?? safeCode(error?.message) ?? 'RUNTIME_ERROR');
  }
}
