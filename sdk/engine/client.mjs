import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export class AgentScapeClientError extends Error {
  constructor(code, message = code, { details, usage = false } = {}) {
    super(message);
    this.name = 'AgentScapeClientError';
    this.code = code;
    this.details = details;
    this.usage = usage;
  }
}

export const usageError = (message, code = 'INVALID_ARGUMENTS') =>
  new AgentScapeClientError(code, message, { usage: true });
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const UUID=/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;
const safeCode = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(value) ? value : undefined;

function transportError(error, signal) {
  if (error instanceof AgentScapeClientError) return error;
  if (signal?.reason?.name === 'TimeoutError' || error?.name === 'TimeoutError' || error?.code === 'REQUEST_TIMEOUT') {
    return new AgentScapeClientError('TIMEOUT', 'Request timed out. Inspect state before repeating an edit.');
  }
  if (signal?.aborted || error?.name === 'AbortError') return new AgentScapeClientError('CANCELLED');
  if (error?.status === 401 || error?.status === 403) {
    return new AgentScapeClientError('AUTHENTICATION_FAILED', 'MCP credentials or endpoint are not authorized.');
  }
  return new AgentScapeClientError('MCP_TRANSPORT_ERROR', 'MCP request failed.',
    Number.isInteger(error?.status) ? { details: { httpStatus: error.status } } : {});
}

function validateRevisionArgs(world, after, limit) {
  if (typeof world !== 'string' || !world || !Number.isSafeInteger(limit) || limit < 1 || limit > 128 ||
      (after !== undefined && (!isObject(after) || typeof after.worldSessionId !== 'string' ||
        !Number.isSafeInteger(after.revision) || after.revision < 0))) throw usageError('Invalid revision cursor or page bounds.');
}
function validateRevisionPage(page, world, after, limit) {
  if (!isObject(page) || !['ok', 'snapshot-required'].includes(page.status) ||
      page.cursor?.worldSessionId !== world || !Number.isSafeInteger(page.cursor.revision) || page.cursor.revision < 0 ||
      !Array.isArray(page.revisions) || page.revisions.length > limit || typeof page.hasMore !== 'boolean') {
    throw new AgentScapeClientError('INVALID_REVISION_PAGE');
  }
  if (page.status === 'snapshot-required') {
    if (page.revisions.length || page.hasMore) throw new AgentScapeClientError('INVALID_REVISION_PAGE');
  } else if (!after || after.worldSessionId !== world ||
      page.revisions.some((revision, i) => !Number.isSafeInteger(revision) || revision !== after.revision + i + 1) ||
      page.cursor.revision !== after.revision + page.revisions.length || (page.hasMore && !page.revisions.length)) {
    throw new AgentScapeClientError('INVALID_REVISION_PAGE');
  }
}

export async function connect({ url = 'http://127.0.0.1:39015/mcp', token, timeout = 30000, signal } = {}) {
  if (typeof token !== 'string' || token.length < 32 || /\s/.test(token)) throw usageError('Set AGENTSCAPE_MCP_TOKEN to an authorized bearer token (at least 32 characters).', 'TOKEN_REQUIRED');
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 600000) throw usageError('Timeout must be 1–600000 milliseconds.');
  let endpoint;
  try { endpoint = new URL(url); } catch { throw usageError('MCP URL is invalid.'); }
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw usageError('MCP URL must not contain credentials, a query or a fragment.');
  }
  if (endpoint.pathname === '/') endpoint.pathname = '/mcp';
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname))) {
    throw usageError('Use HTTPS for non-loopback MCP endpoints.');
  }
  const client = new Client({ name: 'agentscape', version: '1' });
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: 'Bearer ' + token }, redirect: 'error' }
  });
  // Do not echo the bearer in errors, even if a remote returns it in diagnostics.
  const redact = data => isObject(data)
    ? JSON.parse(JSON.stringify(data).replaceAll(JSON.stringify(token).slice(1, -1), '[redacted]'))
    : undefined;
  const catalog = new Map();
  const deadline = AbortSignal.timeout(timeout);
  const bootstrapSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    await client.connect(transport, { timeout, signal: bootstrapSignal });
    const seen = new Set();
    let cursor;
    do {
      const page = await client.listTools({ cursor }, { timeout, signal: bootstrapSignal });
      for (const tool of page.tools) catalog.set(tool.name, tool);
      cursor = page.nextCursor;
      if (cursor && (seen.has(cursor) || seen.size >= 100)) throw new AgentScapeClientError('INVALID_TOOL_CATALOG');
      if (cursor) seen.add(cursor);
    } while (cursor);
  } catch (error) {
    await client.close().catch(() => {});
    throw transportError(error, bootstrapSignal);
  }

  async function call(name, input = {}, options = {}) {
    const tool = catalog.get(name);
    if (!tool) throw usageError('Tool not available in this MCP catalog: ' + name, 'TOOL_UNAVAILABLE');
    if (!isObject(input)) throw usageError('Expected a JSON object.');
    const args = { ...input };
    const fields = tool.inputSchema.properties;
    if (options.world !== undefined && Object.hasOwn(fields || {}, 'worldSessionId')) {
      if (args.worldSessionId != null && args.worldSessionId !== options.world) throw usageError('Conflicting world IDs.');
      args.worldSessionId = options.world;
    }
    if (tool.inputSchema.required?.includes('requestId')) args.requestId ??= randomUUID();
    let result;
    try {
      result = await client.callTool({ name, arguments: args }, undefined, { timeout, signal: options.signal });
    } catch (error) {
      const failure = transportError(error, options.signal);
      if (typeof args.requestId === 'string') failure.details = redact({ ...failure.details, requestId: args.requestId });
      throw failure;
    }
    const chunks = result.content || [];
    const index = chunks.findIndex(part => part.type === 'text');
    let data = result.structuredContent;
    if (data === undefined && index !== -1) {
      const text = chunks[index].text;
      try { data = JSON.parse(text); } catch { data = text; }
    }
    const versioned = name === 'world_operation_execute' && data?.version === 1 && typeof data.ok === 'boolean';
    // Status tools can report a failed job without making the status read fail.
    if (result.isError || (versioned && !data.ok) ||
        (['scene_apply', 'scene_add_model', 'scene_transform_transaction'].includes(name) && (data?.status === 'failed' || data?.state === 'failed'))) {
      const details = redact({ ...(isObject(data) && data),
        ...(name !== 'world_operation_execute' && typeof args.requestId === 'string' && { requestId: args.requestId }) });
      throw new AgentScapeClientError(safeCode(details.error?.code) ?? safeCode(details.diagnostics?.[0]?.code) ??
        safeCode(details.code) ?? 'MCP_TOOL_FAILED', 'MCP operation failed.', { details });
    }
    if (name === 'world_operation_execute' && !versioned) throw new AgentScapeClientError('INVALID_OPERATION_RESULT');
    if (versioned) {
      // Scope and correlation fields belong to the server response. Creating or
      // restoring a world returns its new ID in data, not in the request echo.
      if (data.operation !== args.operation || data.requestId !== args.requestId ||
          data.worldSessionId !== args.worldSessionId) throw new AgentScapeClientError('INVALID_OPERATION_RESULT');
      return data;
    }
    const attachments = chunks.filter((_, i) => i !== index);
    return { version: 1, ok: true, data: data ?? null, ...(args.requestId && { requestId: args.requestId }),
      ...(Number.isSafeInteger(data?.revision) && { revision: data.revision }),
      ...(attachments.length > 0 && { attachments }) };
  }

  let availableOperations;
  async function operations({ signal } = {}) {
    if (!catalog.has('world_operation_list')) return [];
    if (!availableOperations) {
      const { data } = await call('world_operation_list', {}, { signal });
      if (data?.version !== 1 || !Array.isArray(data.operations)) throw new AgentScapeClientError('INVALID_OPERATION_CATALOG');
      availableOperations = data.operations;
    }
    return availableOperations;
  }

  async function execute(operation, params = {}, { world, requestId, expectedRevision, signal } = {}) {
    if(world!==undefined&&(typeof world!=='string'||!UUID.test(world)))throw usageError('Invalid world UUID.');
    if(requestId!==undefined&&(typeof requestId!=='string'||!UUID.test(requestId)))throw usageError('Invalid request-id UUID.');
    if(expectedRevision!==undefined&&(!Number.isSafeInteger(expectedRevision)||expectedRevision<0))throw usageError('Expected revision must be a nonnegative safe integer.');
    const spec = (await operations({ signal })).find(item => item.name === operation);
    if (!spec) throw usageError('Operation not available in this MCP catalog: ' + operation, 'OPERATION_UNAVAILABLE');
    if (world !== undefined && spec.worldSessionId === 'none') throw usageError('This operation does not take a world ID.');
    if (world === undefined && spec.worldSessionId === 'required') throw usageError('Specify --world UUID or AGENTSCAPE_WORLD.');
    if (requestId !== undefined && spec.requestId === 'unsupported' && !spec.supportsOptionalRequestId) throw usageError('This operation does not accept a request ID.');
    if (expectedRevision !== undefined && !spec.supportsExpectedRevision) throw usageError('This operation does not accept an expected revision.');
    if (spec.requiresExpectedRevision && expectedRevision === undefined) throw usageError('This operation requires an expected revision.', 'REVISION_REQUIRED');
    if (spec.requestId === 'required' || spec.supportsOptionalRequestId) requestId ??= randomUUID();
    return call('world_operation_execute', { version: 1, operation, params, worldSessionId: world, requestId, expectedRevision }, { signal });
  }

  async function prepareUpdate(world, id, changes, { expectedRevision, requestId, signal, allowLegacyFullTransform=false } = {}) {
    if (!world || !id || !isObject(changes) || !Object.keys(changes).length) throw usageError('A world, object ID and transform change are required.');
    if(Object.keys(changes).some(key=>!['position','quaternion','scale'].includes(key)))throw usageError('Unknown transform field.');
    if(!allowLegacyFullTransform){
      if(!(await operations({signal})).some(spec=>spec.name==='object.patchTransform'))
        throw usageError('Server lacks atomic pose patch; upgrade or explicitly enable legacy full-transform overwrite.', 'PATCH_TRANSFORM_UNAVAILABLE');
      const {data}=await inspectPhysics(world,id,{signal});
      if(expectedRevision!==undefined&&expectedRevision!==data.revision)throw new AgentScapeClientError('REVISION_CONFLICT');
      return {operation:'object.patchTransform',params:{id,changes:structuredClone(changes)},
        options:{world,expectedRevision:data.revision,requestId:requestId??randomUUID()}};
    }
    let offset = 0;
    let revision = expectedRevision;
    while (offset != null) {
      const { data } = await execute('query.objects', { offset, limit: 100 }, { world, signal });
      revision ??= data.revision;
      if (!Number.isSafeInteger(revision) || revision !== data.revision) throw new AgentScapeClientError('REVISION_CONFLICT');
      if (!Array.isArray(data.objects)) throw new AgentScapeClientError('INVALID_OBJECT_PAGE');
      const item = data.objects.find(object => object.id === id);
      if (item) {
        if (!Array.isArray(item.transform?.position) || !Array.isArray(item.transform?.quaternion) ||
            !Number.isFinite(item.transform?.scale)) throw new AgentScapeClientError('TRANSFORM_NOT_AVAILABLE');
        return { operation:'object.setTransform', params:{id,transform:{...item.transform,...changes}},
          options:{world,expectedRevision:revision,requestId:requestId??randomUUID()} };
      }
      if (data.nextOffset != null && (!Number.isSafeInteger(data.nextOffset) || data.nextOffset <= offset)) {
        throw new AgentScapeClientError('INVALID_OBJECT_PAGE');
      }
      offset = data.nextOffset;
    }
    throw new AgentScapeClientError('OBJECT_NOT_FOUND');
  }

  // prepareUpdate is read-only. Persist this exact envelope before sending; a
  // retry must reuse it, rather than rereading state and guessing new arguments.
  async function update(world,id,changes,options={}) {
    const prepared=await prepareUpdate(world,id,changes,options);
    return execute(prepared.operation,prepared.params,{...prepared.options,signal:options.signal});
  }
  async function waitTask(world,jobId,{timeoutMs=30000,pollMs=100,signal}={}) {
    if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>600000||
      !Number.isSafeInteger(pollMs)||pollMs<20||pollMs>5000)throw usageError('Invalid task wait bounds.');
    const deadline=AbortSignal.timeout(timeoutMs);
    const bounded=signal?AbortSignal.any([signal,deadline]):deadline;
    try {
      for(;;){
        bounded.throwIfAborted();
        try {
          const receipt=await execute('task.status',{jobId},{world,signal:bounded});
          if(receipt.data.status!=='running')return receipt;
        } catch(error){if(error.code!=='SESSION_BUSY')throw error;}
        await delay(pollMs,undefined,{signal:bounded});
      }
    }catch(error){
      const failure=transportError(error,bounded);
      if(failure.code==='TIMEOUT')throw new AgentScapeClientError('TIMEOUT','Task wait timed out. Check task status or explicitly cancel it.');
      throw failure;
    }
  }
  async function snapshot(world, { pageSize = 100, attempts = 3, maxObjects = 100000, signal } = {}) {
    if (typeof world !== 'string' || !world) throw usageError('An explicit world ID is required.');
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 1000 ||
        !Number.isSafeInteger(attempts) || attempts < 1 || attempts > 3 ||
        !Number.isSafeInteger(maxObjects) || maxObjects < 1 || maxObjects > 100000) {
      throw usageError('Invalid snapshot bounds.');
    }
    const deadline = AbortSignal.timeout(timeout);
    const readSignal = signal ? AbortSignal.any([deadline, signal]) : deadline;
    // world.status uses the headless manager, not the mutable Studio bridge.
    // Studio's non-code world observations lack a runtime identity.
    const status = await execute('world.status', {}, { world, signal: readSignal });
    if (status.data?.worldSessionId !== world) throw new AgentScapeClientError('INVALID_OPERATION_RESULT');
    // World revisions cover managed edits, not every physics frame. Never merge
    // pages from different revisions or replay ambiguous edits during recovery.
    for (let attempt = 0; attempt < attempts; attempt++) {
      const objects = [], ids = new Set();
      let revision, total, offset = 0, changed = false;
      for (let page = 0; page < 1000; page++) {
        if (readSignal.aborted) throw transportError(readSignal.reason, readSignal);
        const result = await execute('query.objects', { offset, limit: pageSize }, { world, signal: readSignal });
        const data = result.data;
        if (isObject(data) && Object.hasOwn(data, 'projectBinding')) {
          throw new AgentScapeClientError('SNAPSHOT_SCOPE_UNSUPPORTED', 'Studio runtime snapshots require stable runtime identity.');
        }
        if (data?.schema !== 'agentscape.scene-object-page' || data.schemaVersion !== 1 ||
            !Number.isSafeInteger(data.revision) || data.revision < 0 || data.revision !== result.revision ||
            !Number.isSafeInteger(data.total) || data.total < 0 || data.offset !== offset || !Array.isArray(data.objects)) {
          throw new AgentScapeClientError('INVALID_OBJECT_PAGE');
        }
        if (revision !== undefined && (revision !== data.revision || total !== data.total)) { changed = true; break; }
        revision = data.revision;
        total = data.total;
        if (total > maxObjects) throw new AgentScapeClientError('SNAPSHOT_LIMIT');
        const count = Math.min(pageSize, total - offset);
        const nextOffset = offset + count < total ? offset + count : null;
        if (count < 0 || data.objects.length !== count || data.nextOffset !== nextOffset) {
          throw new AgentScapeClientError('INVALID_OBJECT_PAGE');
        }
        for (const object of data.objects) {
          if (!isObject(object) || typeof object.id !== 'string' || !object.id || ids.has(object.id)) {
            throw new AgentScapeClientError('INVALID_OBJECT_PAGE');
          }
          ids.add(object.id);
          objects.push(object);
        }
        if (nextOffset === null) return { worldSessionId: world, revision, total, objects };
        offset = nextOffset;
      }
      if (!changed) throw new AgentScapeClientError('SNAPSHOT_LIMIT');
    }
    throw new AgentScapeClientError('REVISION_CONFLICT', 'World changed during snapshot recovery. Try again later.');
  }

  async function revisions(world, { after, limit = 32, signal } = {}) {
    validateRevisionArgs(world, after, limit);
    const result = await execute('world.revisions', { after, limit }, { world, signal });
    validateRevisionPage(result.data, world, after, limit);
    return result;
  }

  const subscriptions = new AbortController();
  async function* watchRevisions(world, { after, limit = 32, signal } = {}) {
    validateRevisionArgs(world, after, limit);
    if (!catalog.has('scene_revision_read') || !endpoint.pathname.endsWith('/mcp')) {
      throw usageError('An owner MCP endpoint with headless revisions is required.', 'OPERATION_UNAVAILABLE');
    }
    const local = new AbortController();
    const live = AbortSignal.any([subscriptions.signal, local.signal, ...(signal ? [signal] : [])]);
    // Bound connection establishment, not the lifetime of an idle healthy stream.
    const deadline = setTimeout(() => local.abort(new DOMException('Connection timed out','TimeoutError')),timeout);
    let reader;
    try {
      const response = await fetch(new URL('world-events',endpoint), {
        method:'POST', redirect:'error', signal:live,
        headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/x-ndjson'},
        body:JSON.stringify({worldSessionId:world,after,limit})
      });
      clearTimeout(deadline);
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) throw new AgentScapeClientError('AUTHENTICATION_FAILED');
        const code = {400:'INVALID_ARGUMENTS',404:'SESSION_OR_STREAM_NOT_FOUND',409:'PROJECT_RUNTIME_QUARANTINED',429:'REVISION_STREAM_OR_RATE_LIMIT'};
        throw new AgentScapeClientError(code[response.status] ?? 'MCP_TRANSPORT_ERROR');
      }
      if (!response.body || !/^application\/x-ndjson(?:;|$)/i.test(response.headers.get('content-type') ?? '')) throw new AgentScapeClientError('INVALID_REVISION_STREAM');
      reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8',{fatal:true});
      let pending = '';
      for (;;) {
        const {done,value} = await reader.read();
        if (done) throw new AgentScapeClientError('REVISION_STREAM_DISCONNECTED');
        const lines = (pending+decoder.decode(value,{stream:true})).split('\n');
        pending = lines.pop();
        if (pending.length > 8192) throw new AgentScapeClientError('INVALID_REVISION_STREAM');
        for (const line of lines) {
          live.throwIfAborted();
          if (!line) continue;
          if (line.length > 8192) throw new AgentScapeClientError('INVALID_REVISION_STREAM');
          let page;
          try { page = JSON.parse(line); } catch { throw new AgentScapeClientError('INVALID_REVISION_STREAM'); }
          if (['SESSION_CLOSED','PROJECT_RUNTIME_QUARANTINED'].includes(page?.error)) throw new AgentScapeClientError(page.error);
          validateRevisionPage(page, world, after, limit);
          after = { ...page.cursor };
          yield page;
        }
      }
    } catch (error) { throw transportError(error,live); }
    finally { clearTimeout(deadline); local.abort(); await reader?.cancel().catch(() => {}); reader?.releaseLock(); }
  }

  async function transformTransaction(world, transforms, { expectedRevision, requestId, signal } = {}) {
    return execute('scene.transformTransaction', { transforms }, { world, expectedRevision, requestId, signal });
  }

  const inspectPhysics = (world, id, { signal } = {}) =>
    execute('physics.inspect', { id }, { world, signal });
  const previewNavigation = (world, request, { signal } = {}) =>
    execute('navigation.preview', request, { world, signal });
  const diagnoseNavigation = (world, request, { signal } = {}) =>
    execute('navigation.diagnose', request, { world, signal });
  const navigate = (world, request, { expectedRevision, requestId, signal } = {}) =>
    execute('navigation.move', request, { world, expectedRevision, requestId, signal });

  return { server: client.getServerVersion(), tools: [...catalog.values()], operations, call, execute, update, prepareUpdate, waitTask, snapshot, revisions, watchRevisions, transformTransaction,
    inspectPhysics, previewNavigation, diagnoseNavigation, navigate,
    close: () => { subscriptions.abort(); return client.close(); } };
}
