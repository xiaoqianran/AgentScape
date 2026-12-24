#!/usr/bin/env node
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const leadingJson = argv[0] === '--json';
if (leadingJson) argv.shift();
const [command, ...args] = argv;
const remote = ['connect','doctor','tools','call','op','status','world','object','inspect','query','scene','task','asset','simulate','physics','navigation'];

if (command === 'mcp') {
  const { startServer } = await import('./dist/mcp.js');
  const server = await startServer({
    tokens: JSON.parse(process.env.AGENTSCAPE_MCP_TOKENS || '[]'),
    toolProfile: process.env.AGENTSCAPE_MCP_TOOL_PROFILE,
    codeExecution: {
      mode: process.env.AGENTSCAPE_CODE_EXECUTION || 'worker-wasm',
      authorized: process.env.AGENTSCAPE_TRUSTED_CODE === '1',
      remote: process.env.AGENTSCAPE_PUBLIC_SERVICE === '1'
    }
  });
  console.log('AgentScape MCP: http://127.0.0.1:' + server.port + '/mcp');
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => server.close().then(() => process.exit(0)));
  }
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
    const { AgentScapeClientError } = await import('./client.mjs').catch(() => ({}));
    const known = AgentScapeClientError && error instanceof AgentScapeClientError;
    const code = known ? error.code : 'CLI_ERROR';
    console.error(JSON.stringify({ version: 1, ok: false, error: {
      code, message: known ? error.message : 'AgentScape CLI failed.'
    }, ...(known && error.details !== undefined && { details: error.details }) }));
    process.exitCode = code === 'TIMEOUT' ? 124 : code === 'CANCELLED' ? 130 : known && error.usage ? 2 : 1;
  }
} else {
  if (command && command !== '--help' && command !== 'help' && command !== '-h') {
    console.error(JSON.stringify({ version: 1, ok: false, error: {
      code: 'UNKNOWN_COMMAND', message: 'Unknown command. See agentscape --help.'
    } }));
    process.exitCode = 2;
  } else {
    const { remoteHelp } = await import('./remote.mjs');
    console.log('Local: agentscape starter [directory] | assets [public-directory] | mcp | web/start [--worlds directory] | list | open <slug> | run <entry> --worlds directory');
    console.log(remoteHelp);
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
