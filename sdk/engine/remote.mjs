import { randomUUID } from 'node:crypto';
import { addAbortSignal } from 'node:stream';
import { parseArgs } from 'node:util';
import { AgentScapeClientError, connect, usageError } from './client.mjs';

export const remoteHelp = `Remote commands (JSON on stdout, errors on stderr):
  connect | doctor [--world UUID] | tools [tool] | call <tool> [--stdin] | op <operation> [--stdin]
  status | world list|create|open|status|attach|save|restore <save-id>|close
  world revisions [--after-revision N --limit 1-128] | world snapshot [--page-size 1-1000]
  world watch [--after-revision N --limit 1-128 --count N] (one NDJSON line per revision page)
  query | object list [--limit 50 --offset 0]
  inspect <id> [--actor <id>] | object get <id> [--actor <id>] | object delete <id>
  object create <builtin-name|asset-ref|box> [--name <id> --position x,y,z]
  object update <id> [--position x,y,z --scale n --quaternion x,y,z,w --legacy-full-transform]
  object move <id> --to x,y,z | object scale <id> --uniform n
  scene observe | scene save [--format inline|world-file] | scene interact --stdin [--expected-revision N]
  scene transaction --stdin --expected-revision N [--request-id UUID]
  task status|cancel|wait <job-id> [wait: --require-verified] | scene <tool-suffix> [--stdin] | asset <tool-suffix> [--stdin]
  physics inspect <object-id>
  navigation preview|diagnose <actor-id> --to x,y,z
  navigation move <actor-id> --to x,y,z --expected-revision N [--request-id UUID]
  simulate step --steps <1-600> [--world UUID --request-id UUID --expected-revision N]
Options: --json --url <url> --world <uuid> --timeout <ms>.
Edits may accept --request-id <uuid> and --expected-revision <integer>.
Use AGENTSCAPE_MCP_TOKEN; AGENTSCAPE_MCP_URL and AGENTSCAPE_WORLD are optional.`;

const string = { type: 'string' };
const flags = { url: string, world: string, timeout: string, json: { type: 'boolean' }, help: { type: 'boolean' },
  'legacy-full-transform': { type:'boolean' }, 'require-verified':{type:'boolean'}, stdin: { type: 'boolean' }, to: string, uniform: string, scale: string, quaternion: string, position: string,
  name: string, actor: string, limit: string, offset: string, format: string, steps: string, 'after-revision': string, 'page-size': string, count: string,
  'expected-revision': string, 'request-id': string };
const globals = ['url', 'timeout', 'json', 'help'];
const revisionFlags = ['expected-revision', 'request-id'];
const numeric = (value, label, { min = -Infinity, max = Infinity, integer = false } = {}) => {
  const n = value === undefined || !value.trim() ? NaN : Number(value);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isSafeInteger(n))) throw usageError('Invalid ' + label + '.');
  return n;
};
const positive = (value, label) => {
  const n = numeric(value, label);
  if (n <= 0) throw usageError(label + ' must be positive.');
  return n;
};
const vector = (value, size) => {
  const parts = value?.split(',');
  if (parts?.length !== size) throw usageError('Expected ' + size + ' comma-separated numbers.');
  return parts.map(part => numeric(part, 'vector component'));
};
const required = (value, label) => {
  if (!value) throw usageError('Specify ' + label + '.');
  return value;
};

async function readInput(signal) {
  const input = addAbortSignal(signal, process.stdin);
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of input) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 10 * 1024 * 1024) throw usageError('JSON input exceeds 10 MiB.');
      chunks.push(bytes);
    }
  } catch (error) {
    if (signal.aborted) throw new AgentScapeClientError('TIMEOUT', 'Timed out while reading stdin.');
    if (error instanceof AgentScapeClientError) throw error;
    throw usageError('Could not read stdin.');
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw usageError('Invalid JSON on stdin.'); }
  if (!data || Array.isArray(data) || typeof data !== 'object') throw usageError('Expected a JSON object on stdin.');
  return data;
}

export async function runRemote(command, args, env = process.env) {
  let parsed;
  try { parsed = parseArgs({ args, allowPositionals: true, options: flags }); }
  catch { throw usageError('Invalid command arguments. See agentscape --help.'); }
  const { values: v, positionals: [action, id, ...extra] } = parsed;
  if (v.help) return { version: 1, ok: true, data: { help: remoteHelp } };
  if (extra.length) throw usageError('Unexpected arguments.');
  const timeout = numeric(v.timeout ?? '30000', '--timeout', { min: 1, max: 600000, integer: true });
  const signal = AbortSignal.timeout(timeout);
  const world = v.world ?? (env.AGENTSCAPE_WORLD || undefined);
  const selectWorld = () => required(world, '--world UUID or AGENTSCAPE_WORLD');
  const options = (...allowed) => {
    const unsupported = Object.keys(v).find(key => !globals.includes(key) && !allowed.includes(key));
    if (unsupported) throw usageError('Option --' + unsupported + ' does not apply to this command.');
  };
  const noId = () => { if (id !== undefined) throw usageError('Unexpected argument.'); };
  const editOptions = () => ({ requestId: v['request-id'],
    expectedRevision: v['expected-revision'] === undefined ? undefined :
      numeric(v['expected-revision'], '--expected-revision', { min: 0, integer: true }), signal });
  const formPage = () => ({
    offset: numeric(v.offset ?? '0', '--offset', { min: 0, max: 1000000, integer: true }),
    limit: numeric(v.limit ?? '50', '--limit', { min: 1, max: 1000, integer: true })
  });
  const op = (operation, params, opt = {}) => client => client.execute(operation, params, { ...opt, signal });
  const legacy = (name, input, opt = {}) => client => client.call(name, input, { ...opt, signal });
  const status = () => world ? op('world.status', {}, { world }) : op('world.list', {});
  let invoke;

  if (command === 'doctor') {
    options('world'); noId();
    if (action !== undefined) throw usageError('Unexpected argument.');
    invoke = async client => {
      const operations = await client.operations({ signal });
      const data = { node: process.version, server: client.server, authorized: true,
        toolCount: client.tools.length, worldOperationVersion: operations.length ? 1 : null };
      if (world) data.world = (await client.call('session_status', {}, { world, signal })).data;
      return { version: 1, ok: true, data };
    };
  } else if (command === 'connect' || command === 'tools') {
    options();
    noId();
    if (command === 'connect' && action !== undefined) throw usageError('Unexpected argument.');
    invoke = async client => {
      const tools = client.tools.filter(tool => !action || tool.name === action);
      if (action && !tools.length) throw usageError('Tool not available in this MCP catalog.', 'TOOL_UNAVAILABLE');
      return { version: 1, ok: true, data: command === 'tools' ? tools : {
        server: client.server, tools: tools.map(tool => tool.name), operations: await client.operations({ signal })
      } };
    };
  } else if (command === 'op') {
    options('world', 'stdin', ...revisionFlags); noId();
    required(action, 'operation name');
    const input = v.stdin ? await readInput(signal) : {};
    invoke = async client => {
      const spec = (await client.operations({ signal })).find(item => item.name === action);
      const selected = v.world ?? (spec?.worldSessionId === 'none' ? undefined : world);
      return client.execute(action, input, { ...editOptions(), world: selected });
    };
  } else if (command === 'status') {
    options('world'); noId();
    if (action !== undefined) throw usageError('Unexpected argument.');
    invoke = status();
  } else if (command === 'world') {
    switch (action) {
      case 'list':
        options(); noId();
        invoke=op('world.list',{});
        break;
      case 'open':
      case 'create':
        options('request-id'); noId();
        invoke = op('world.create', {}, {requestId:v['request-id']});
        break;
      case 'status':
        options('world'); noId();
        invoke = status();
        break;
      case 'watch':
      case 'revisions': {
        const watch = action === 'watch';
        options('world', 'after-revision', 'limit', ...(watch ? ['count'] : [])); noId();
        const worldId = selectWorld();
        const after = v['after-revision'] === undefined ? undefined : {
          worldSessionId: worldId, revision: numeric(v['after-revision'], '--after-revision', { min: 0, integer: true })
        };
        const limit = numeric(v.limit ?? '32', '--limit', { min: 1, max: 128, integer: true });
        const count = v.count === undefined ? Infinity : numeric(v.count,'--count',{min:1,integer:true});
        invoke = watch ? async client => {
          let n = 0;
          for await (const page of client.watchRevisions(worldId,{after,limit,signal:v.timeout ? signal : undefined})) {
            await new Promise((resolve,reject) => process.stdout.write(JSON.stringify(page)+'\n',error=>error?reject(error):resolve()));
            if (++n >= count) break;
          }
        } : client => client.revisions(worldId, { after, limit, signal });
        break;
      }
      case 'snapshot': {
        options('world', 'page-size'); noId();
        const worldId = selectWorld();
        const pageSize = numeric(v['page-size'] ?? '100', '--page-size', { min: 1, max: 1000, integer: true });
        invoke = async client => ({ version: 1, ok: true, data: await client.snapshot(worldId, { pageSize, signal }) });
        break;
      }
      case 'attach':
        options('world'); noId();
        invoke = legacy('session_attach', {}, { world });
        break;
      case 'save':
      case 'close':
        options('world'); noId();
        invoke = op('world.' + action, {}, { world: selectWorld() });
        break;
      case 'restore':
        options('request-id');
        invoke = op('world.restore', { saveId: required(id, 'save ID') }, { requestId: v['request-id'] });
        break;
      default: throw usageError('Unknown world command. See agentscape --help.');
    }
  } else if (command === 'query' || (command === 'object' && action === 'list')) {
    options('world', 'limit', 'offset'); noId();
    if (command === 'query' && action !== undefined) throw usageError('Unexpected argument.');
    invoke = op('query.objects', formPage(), { world: selectWorld() });
  } else if (command === 'inspect' || (command === 'object' && action === 'get')) {
    options('world', 'actor');
    if (command === 'inspect') noId();
    invoke = op('object.inspect', { id: required(command === 'inspect' ? action : id, 'object ID'), actor:v.actor }, { world: selectWorld() });
  } else if (command === 'object') {
    required(id, 'object ID or asset reference');
    if (action === 'create') {
      options('world', 'name', 'position', ...revisionFlags);
      const edit = { ...editOptions(), world: selectWorld() };
      if (edit.requestId && !v.name) throw usageError('Use --name with --request-id so a retry uses the same object ID.');
      const model = { id: v.name ?? (id.includes('://') ? 'object' : id) + '_' + randomUUID().slice(0, 8),
        position: vector(v.position ?? '0,0,0', 3) };
      if (id === 'box') {
        if (edit.expectedRevision !== undefined) throw usageError('Box recipes do not support --expected-revision.');
        model.asset = { schema: 'agentscape.asset-recipe', schemaVersion: 1, id: 'cli/box',
          parts: [{ id: 'body', geometry: { type: 'box', size: [1, 1, 1] } }] };
        invoke = legacy('scene_add_model', { model, requestId: edit.requestId }, { world: edit.world });
      } else {
        model.asset = id.includes('://') ? id : 'builtin://' + id;
        invoke = op('object.create', model, edit);
      }
    } else if (action === 'delete') {
      options('world', ...revisionFlags);
      invoke = op('object.remove', { id }, { ...editOptions(), world: selectWorld() });
    } else if (['update', 'move', 'scale'].includes(action)) {
      const fields = { update: ['position', 'scale', 'quaternion'], move: ['to'], scale: ['uniform'] };
      options('world', ...revisionFlags, 'legacy-full-transform', ...fields[action]);
      const edit = { ...editOptions(), world: selectWorld() };
      const changes = {};
      const position = v.to ?? v.position, scale = v.uniform ?? v.scale;
      if (position !== undefined) changes.position = vector(position, 3);
      if (scale !== undefined) changes.scale = positive(scale, 'scale');
      if (v.quaternion !== undefined) changes.quaternion = vector(v.quaternion, 4);
      if (!Object.keys(changes).length) throw usageError('Specify a transform change.');
      invoke = client => client.update(edit.world, id, changes, { ...edit, allowLegacyFullTransform: v['legacy-full-transform'] });
    } else throw usageError('Unknown object command. See agentscape --help.');
  } else if (command === 'scene' && ['observe', 'save', 'interact'].includes(action)) {
    noId();
    if (action === 'observe') {
      options('world');
      invoke = legacy('scene_observe', {}, { world: selectWorld() });
    } else if (action === 'save') {
      options('world', 'format');
      if (v.format !== undefined && !['inline', 'world-file'].includes(v.format)) throw usageError('Invalid --format.');
      invoke = op('scene.save', { format: v.format }, { world: selectWorld() });
    } else {
      options('world', 'stdin', ...revisionFlags);
      if (!v.stdin) throw usageError('Use --stdin and pass a Scene interaction JSON object.');
      const selected = selectWorld();
      invoke = op('scene.interact', { interaction: await readInput(signal) }, { world: selected, ...editOptions() });
    }
  } else if (command === 'scene' && action === 'transaction') {
    options('world', 'stdin', ...revisionFlags); noId();
    if (!v.stdin) throw usageError('Pass a JSON object containing transforms with --stdin.');
    const edit = editOptions();
    if (edit.expectedRevision === undefined) throw usageError('Specify --expected-revision.', 'REVISION_REQUIRED');
    const selected = selectWorld();
    invoke = op('scene.transformTransaction', await readInput(signal), { ...edit, world: selected });
  } else if (command === 'physics' && action === 'inspect') {
    options('world');
    const worldId = selectWorld(), objectId = required(id, 'object ID');
    invoke = client => client.inspectPhysics(worldId, objectId, { signal });
  } else if (command === 'navigation' && ['preview', 'diagnose', 'move'].includes(action)) {
    options('world', 'to', ...(action === 'move' ? revisionFlags : []));
    const worldId = selectWorld(), actor = required(id, 'actor ID'), position = vector(v.to, 3);
    if (position.some(n => Math.abs(n) > 100)) throw usageError('Navigation coordinates must be between -100 and 100.');
    if (action === 'move') {
      const edit = editOptions();
      if (edit.expectedRevision === undefined) throw usageError('Specify --expected-revision.', 'REVISION_REQUIRED');
      invoke = client => client.navigate(worldId, { actor, position }, edit);
    } else {
      invoke = client => client[action === 'preview' ? 'previewNavigation' : 'diagnoseNavigation'](worldId, { actor, position }, { signal });
    }
  } else if (command === 'simulate' && action === 'step') {
    options('world', 'steps', ...revisionFlags); noId();
    const steps = numeric(v.steps, '--steps', { min: 1, max: 600, integer: true });
    invoke = op('simulation.step', { steps }, { ...editOptions(), world: selectWorld() });
  } else if (command === 'task' && action==='wait') {
    options('world','require-verified');
    const worldId=selectWorld(),jobId=required(id,'job ID');
    invoke=async client=>{
      const receipt=await client.waitTask(worldId,jobId,{timeoutMs:timeout,signal});
      if(v['require-verified']&&(receipt.data.status!=='succeeded'||receipt.verification?.status!=='verified'))
        throw new AgentScapeClientError('TASK_NOT_VERIFIED','Task finished without verified success.',{details:receipt});
      return receipt;
    };
  } else if (command === 'task' && ['status', 'cancel'].includes(action)) {
    options('world');
    invoke = op('task.' + action, { jobId: required(id, 'job ID') }, { world: selectWorld() });
  } else if (['call', 'asset', 'scene'].includes(command)) {
    options('world', 'stdin'); noId();
    required(action, 'tool name or suffix');
    invoke = legacy(command === 'call' ? action : command + '_' + action,
      v.stdin ? await readInput(signal) : {}, { world });
  } else throw usageError('Unknown remote command. See agentscape --help.');

  const client = await connect({ url: v.url ?? env.AGENTSCAPE_MCP_URL, token: env.AGENTSCAPE_MCP_TOKEN, timeout, signal });
  try { return await invoke(client); }
  finally { await client.close().catch(() => {}); }
}
