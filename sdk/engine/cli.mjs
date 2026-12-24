#!/usr/bin/env node
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const argv = process.argv.slice(2);
const leadingJson = argv[0] === '--json';
if (leadingJson) argv.shift();
const [command, ...args] = argv;
const remote = ['connect','doctor','tools','call','op','status','world','object','inspect','query','scene','task','asset','simulate','physics','navigation'];

if (command === 'mcp') {
  try { await runMcp(args); }
  catch (error) { await reportCliError(error); }
} else if (command === 'web' || command === 'start') {
  // No website is bundled with the engine. This is a convenience forwarding path.
  try {
    const { runStudioCli } = await import('agentscape3d-studio/cli');
    const runtimeModule = args.includes('--worlds') || process.env.AGENTSCAPE_WORLDS_DIR
      ? await import('./dist/runtime-host.js') : null;
    await runStudioCli(args,{runtimeModule});
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    console.error('Install the optional agentscape3d-studio package to run the web command.');
    process.exitCode = 1;
  }
} else if (['list','open','run'].includes(command)) {
  const { runWorldRuntimeCli } = await import('./dist/runtime-host.js');
  await runWorldRuntimeCli(command,args);
} else if (command === 'assets') {
  await installBuiltinAssets(resolve(args[0] || 'public'));
} else if (command === 'starter' || command === 'init') {
  const directory = resolve(args[0] || 'my-agentscape-world');
  await mkdir(directory, { recursive: true });
  if ((await readdir(directory)).length) throw new Error('Starter destination must be empty');
  const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
  const files = {
    'package.json': JSON.stringify({
      name: 'my-agentscape-world', private: true, type: 'module',
      scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
      dependencies: { 'agentscape3d-engine': pkg.version, three: '^0.187.0' },
      devDependencies: { vite: '^8.2.2' }
    }, null, 2),
    'index.html': await readFile(new URL('./starter/index.html', import.meta.url), 'utf8'),
    'main.js': await readFile(new URL('./starter/main.js', import.meta.url), 'utf8')
  };
  for (const [name, text] of Object.entries(files)) {
    await writeFile(resolve(directory, name), text, { flag: 'wx' });
  }
  await installBuiltinAssets(resolve(directory, 'public'));
  console.log('Created ' + directory + '. Run npm install, then npm run dev.');
} else if (remote.includes(command)) {
  try {
    const { runRemote } = await import('./remote.mjs');
    const result = await runRemote(command, leadingJson ? [...args, '--json'] : args);
    if (result !== undefined) console.log(JSON.stringify(result));
  } catch (error) {
    await reportCliError(error);
  }
} else {
  if (command && command !== '--help' && command !== 'help' && command !== '-h') {
    console.error(JSON.stringify({ version: 1, ok: false, error: {
      code: 'UNKNOWN_COMMAND', message: 'Unknown command. See agentscape --help.'
    } }));
    process.exitCode = 2;
  } else {
    const { remoteHelp } = await import('./remote.mjs');
    console.log('Local: agentscape starter [directory] | assets [public-directory] | mcp [--help] | web/start [--worlds directory] | list | open <slug> | run <entry> --worlds directory');
    console.log(remoteHelp);
  }
}

async function reportCliError(error) {
  const { AgentScapeClientError } = await import('./client.mjs').catch(() => ({}));
  const known = AgentScapeClientError && error instanceof AgentScapeClientError;
  const code = known ? error.code : 'CLI_ERROR';
  console.error(JSON.stringify({ version: 1, ok: false, error: {
    code, message: known ? error.message : 'AgentScape CLI failed.'
  }, ...(known && error.details !== undefined && { details: error.details }) }));
  process.exitCode = code === 'TIMEOUT' ? 124 : code === 'CANCELLED' ? 130 : known && error.usage ? 2 : 1;
}

async function runMcp(args) {
  const { AgentScapeClientError, usageError } = await import('./client.mjs');
  let values;
  try {
    ({values} = parseArgs({ args, options: {
      help:{type:'boolean',short:'h'}, port:{type:'string'}, root:{type:'string'}, 'data-root':{type:'string'}
    }}));
  } catch { throw usageError('Invalid MCP startup arguments. See agentscape mcp --help.'); }
  if (values.help) {
    console.log('Usage: agentscape mcp [--port 39015] [--root <session-directory>] [--data-root <asset-directory>]\n'
      + 'Loopback only; port 0 selects a free local port. Configure AGENTSCAPE_MCP_TOKENS (JSON owner-token array, 32+ characters).\n'
      + 'Session and asset directories default to .mcp-sessions and .mcp-assets; AGENTSCAPE_MCP_DATA_ROOT overrides the asset default.\n'
      + 'The server prints its bound MCP URL. No token is printed.');
    return;
  }
  const port = Number(values.port ?? '39015');
  if ((values.port !== undefined && !/^\d+$/.test(values.port)) || !Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535)))
    throw usageError('Port must be 0 or an integer between 1024 and 65535.');
  if ([values.root,values['data-root']].some(path=>path!==undefined&&!path.trim()))
    throw usageError('MCP directory arguments must not be empty.');
  let tokens;
  try { tokens=JSON.parse(process.env.AGENTSCAPE_MCP_TOKENS || '[]'); }
  catch { throw usageError('AGENTSCAPE_MCP_TOKENS must be a JSON array.'); }
  if (!Array.isArray(tokens) || !tokens.length || tokens.some(item=>!item?.identity||typeof item.token!=='string'||item.token.length<32))
    throw usageError('Configure AGENTSCAPE_MCP_TOKENS with an owner and a token of at least 32 characters.', 'TOKEN_REQUIRED');
  let server;
  try {
    const { startServer } = await import('./dist/mcp.js');
    server = await startServer({ tokens, port, root:values.root,
      dataRoot:values['data-root'] ?? (process.env.AGENTSCAPE_MCP_DATA_ROOT || undefined),
      toolProfile:process.env.AGENTSCAPE_MCP_TOOL_PROFILE,
      codeExecution:{
        mode:process.env.AGENTSCAPE_CODE_EXECUTION || 'worker-wasm',
        authorized:process.env.AGENTSCAPE_TRUSTED_CODE === '1',
        remote:process.env.AGENTSCAPE_PUBLIC_SERVICE === '1'
      }
    });
  } catch(error) {
    const configuration = {
      INVALID_MCP_TOOL_PROFILE:'AGENTSCAPE_MCP_TOOL_PROFILE must be full or scene.',
      INVALID_IDLE_TTL:'AGENTSCAPE_MCP_IDLE_TTL_MS must be 1000–86400000.',
      CODE_EXECUTION_MODE_INVALID:'AGENTSCAPE_CODE_EXECUTION is invalid.',
      OS_ISOLATION_REQUIRED:'Public code execution requires OS isolation or disabled mode.',
      CODE_EXECUTION_AUTHORIZATION_REQUIRED:'Trusted local code execution requires explicit authorization.'
    };
    if (Object.hasOwn(configuration,error.message)) throw usageError(configuration[error.message],error.message);
    if (error.code === 'EADDRINUSE') throw new AgentScapeClientError('MCP_PORT_IN_USE','MCP port is already in use. Select another --port.');
    throw new AgentScapeClientError('MCP_START_FAILED','MCP startup failed. Check the local configuration and directory access.');
  }
  console.log('AgentScape MCP: http://127.0.0.1:' + server.port + '/mcp');
  for (const signal of ['SIGINT','SIGTERM']) {
    process.once(signal, () => server.close().then(() => process.exit(0)).catch(()=>process.exit(1)));
  }
}

async function installBuiltinAssets(publicDir) {
  const destination = resolve(publicDir, 'assets');
  await mkdir(destination, { recursive: true });
  for (const name of ['agent-robot.glb', 'cabinet.glb']) {
    const source = new URL('./dist/runtime/public/assets/' + name, import.meta.url);
    const bytes = await readFile(source).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return readFile(new URL('../../public/assets/' + name, import.meta.url)); // unbuilt source checkout
    });
    const target = resolve(destination, name);
    try { await writeFile(target, bytes, { flag:'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!(await readFile(target)).equals(bytes)) throw Error('Refusing to overwrite existing asset: ' + target);
    }
  }
}
