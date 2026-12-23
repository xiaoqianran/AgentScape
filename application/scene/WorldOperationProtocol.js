import * as z from 'zod/v4';
import { modelSchema, operations } from './SceneContracts.js';

const empty = z.strictObject({});
const uuid = z.uuid();
const revision = z.int().nonnegative();
export const worldOperationRequestSchema = z.strictObject({
  version: z.literal(1), operation: z.string().min(1).max(64),
  params: z.record(z.string(), z.unknown()),
  worldSessionId: uuid.optional(), requestId: uuid.optional(), expectedRevision: revision.optional()
});

// Translate names, not behavior. An adapter must invoke the SAME authenticated,
// profile-filtered tool with its original schema, cancellation and session scope.
const edit = (input, make) => ({
  input, tool: 'scene_apply', mode: 'edit', args: params => ({ operations: [make(params)] })
});
const read = (input, tool, args = params => params) => ({ input, tool, mode: 'read', args });
const shapeOf = type => operations.options.find(schema => schema.shape.type.value === type).omit({ type: true });
const catalog = new Map(Object.entries({
  'object.create': edit(modelSchema, model => ({ type: 'add', model })),
  'object.setTransform': edit(shapeOf('setTransform'), params => ({ type: 'setTransform', ...params })),
  'object.remove': edit(shapeOf('remove'), params => ({ type: 'remove', ...params })),
  'object.inspect': read(z.strictObject({ id: z.string().min(1).max(256) }), 'scene_observe', ({ id }) => ({ target: id })),
  'query.objects': read(z.strictObject({
    offset: z.int().min(0).max(1000000).default(0), limit: z.int().min(1).max(1000).default(50)
  }), 'scene_observe'),
  'world.list': { ...read(empty, 'session_status'), session: 'none' },
  'world.status': { ...read(empty, 'session_status'), session: 'required' },
  'world.create': { input: empty, tool: 'session_create', mode: 'lifecycle', session: 'none', args: () => ({}) },
  'world.close': { input: empty, tool: 'session_close', mode: 'lifecycle', session: 'required', args: () => ({}) }
}));

export function listWorldOperations(isAvailable = () => true) {
  return Array.from(catalog, ([name, entry]) => isAvailable(entry.tool) ? {
    name, mode: entry.mode, inputSchema: z.toJSONSchema(entry.input, { io: 'input' }),
    worldSessionId: entry.session ?? 'optional', requestId: entry.mode === 'edit' ? 'required' : 'unsupported',
    supportsExpectedRevision: entry.mode === 'edit'
  } : null).filter(Boolean);
}

const safeCode = code => typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(code) ? code : undefined;

/** Local SDK hot paths deliberately do not invoke this wire protocol. */
export async function dispatchWorldOperation(raw, invoke) {
  const parsed = worldOperationRequestSchema.safeParse(raw);
  const operation = parsed.success ? parsed.data.operation : null;
  const base = { version: 1, operation };
  const fail = code => ({ ...base, ok: false, error: { code } });
  if (!parsed.success) return fail('INVALID_ARGUMENTS');
  const { params, worldSessionId, requestId, expectedRevision } = parsed.data;
  const entry = catalog.get(operation);
  if (!entry) return fail('UNKNOWN_OPERATION');
  const input = entry.input.safeParse(params);
  if (!input.success) return fail('INVALID_ARGUMENTS');
  if (entry.session === 'none' && worldSessionId !== undefined) return fail('WORLD_SESSION_UNSUPPORTED');
  if (entry.session === 'required' && !worldSessionId) return fail('WORLD_SESSION_REQUIRED');
  if (entry.mode === 'edit' && !requestId) return fail('REQUEST_ID_REQUIRED');
  if (entry.mode !== 'edit' && requestId) return fail('REQUEST_ID_UNSUPPORTED');
  if (entry.mode !== 'edit' && expectedRevision !== undefined) return fail('EXPECTED_REVISION_UNSUPPORTED');

  const args = entry.args(input.data);
  if (worldSessionId) args.worldSessionId = worldSessionId;
  if (requestId) args.requestId = requestId;
  if (expectedRevision !== undefined) args.expectedRevision = expectedRevision;
  try {
    const data = await invoke(entry.tool, args);
    if (!data || typeof data !== 'object') return fail('INVALID_OPERATION_RESULT');
    const failed = data.status === 'failed' || data.state === 'failed';
    const code = safeCode(data.diagnostics?.[0]?.code) ?? safeCode(data.code) ?? 'OPERATION_FAILED';
    return {
      ...base, ok: !failed, data, ...(failed && { error: { code } }),
      ...(Number.isSafeInteger(data.revision) && data.revision >= 0 && { revision: data.revision }),
      ...(data.mutation && { mutation: data.mutation }),
      ...(data.verification && { verification: data.verification })
    };
  } catch (error) {
    return fail(error instanceof z.ZodError ? 'INVALID_ARGUMENTS' : safeCode(error?.code) ?? safeCode(error?.message) ?? 'RUNTIME_ERROR');
  }
}
