#!/usr/bin/env node
import { stat, readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const loopbackHosts=new Set(['127.0.0.1','localhost','::1','[::1]']);
const localRequest=request=>{
  try{
    const url=new URL('http://'+request.headers.host);
    return loopbackHosts.has(url.hostname)&&!url.username&&!url.password&&url.pathname==='/';
  }catch{return false;}
};

export async function startStudio({ host = '127.0.0.1', port = 4173,
  siteRoot = fileURLToPath(new URL('./site/', import.meta.url)), worldsDir = null,
  runtimeModule = null } = {}) {
  if(host==='[::1]')host='::1';
  if (!Number.isInteger(Number(port)) || Number(port) < 0 || Number(port) > 65535) {
    throw new Error('Port must be an integer between 0 and 65535');
  }
  const root = resolve(siteRoot);
  let handleWorld=null;
  if(worldsDir){
    if(!loopbackHosts.has(host))throw new Error('WORLD_RUNTIME_REQUIRES_LOOPBACK');
    const runtime=runtimeModule||await import('agentscape3d-engine/runtime-host');
    const baseWorlds=JSON.parse(await readFile(resolve(root,'code-projects/catalog.json'),'utf8'));
    const registry=runtime.createWorldRegistry({directory:resolve(worldsDir),local:true,baseWorlds,
      onInvalid:error=>console.warn('[AgentScape Runtime]',error.message)});
    // Fail early for an invalid root. Individual malformed worlds are skipped.
    registry.list();
    handleWorld=runtime.createWorldRuntimeHandler({registry,
      fallthrough:world=>world.local!==true,logError:error=>console.error('[AgentScape Runtime]',error.message)});
  }
  const types = {
    '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg',
    '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
    '.png': 'image/png', '.svg': 'image/svg+xml',
    '.wasm': 'application/wasm', '.webp': 'image/webp',
    '.woff': 'font/woff', '.woff2': 'font/woff2'
  };
  const server = createServer(async (request, response) => {
    if(handleWorld){
      if(!localRequest(request)){response.writeHead(403).end();return;}
      if(await handleWorld(request,response))return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      let file = resolve(root, pathname.replace(/^\/+/, ''));
      if (file !== root && !file.startsWith(root + sep)) {
        response.writeHead(403).end();
        return;
      }
      if (pathname.endsWith('/')) file = resolve(file, 'index.html');
      else {
        try {
          if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      const info = await stat(file);
      if (!info.isFile()) throw Object.assign(new Error('Missing file'), { code: 'ENOENT' });
      response.writeHead(200, {
        'Content-Type': types[extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': info.size, 'X-Content-Type-Options': 'nosniff'
      });
      if (request.method === 'HEAD') response.end();
      else createReadStream(file).pipe(response);
    } catch (error) {
      const notFound = error.code === 'ENOENT' || error instanceof URIError;
      response.writeHead(notFound ? 404 : 500, {
        'Content-Type': 'text/plain; charset=utf-8'
      }).end(notFound ? 'Not found' : 'Internal server error');
    }
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(Number(port), host, () => {
      server.off('error', fail);
      done({ server, port: server.address().port, host });
    });
  });
}

export async function runStudioCli(args = process.argv.slice(2), optionsForHost = {}) {
  const options = new Map();
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--help') {
      console.log('Usage: agentscape3d-studio [web|start] [--host 127.0.0.1] [--port 4173] [--worlds directory]');
      process.exit(0);
    }
    if (args[i] === 'web' || args[i] === 'start') continue;
    if (!['--host', '--port', '--worlds'].includes(args[i]) || !args[i + 1]) {
      throw new Error('Unknown or incomplete Studio option: ' + args[i]);
    }
    options.set(args[i], args[++i]);
  }
  const instance = await startStudio({
    ...optionsForHost,
    host: options.get('--host') || process.env.AGENTSCAPE_WEB_HOST || '127.0.0.1',
    port: Number(options.get('--port') || process.env.AGENTSCAPE_WEB_PORT || 4173),
    worldsDir: options.get('--worlds') || process.env.AGENTSCAPE_WORLDS_DIR || null
  });
  console.log('AgentScape Studio: http://' + (instance.host.includes(':')?'['+instance.host+']':instance.host) + ':' + instance.port + '/ (Studio: /studio/)');
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => instance.server.close(() => process.exit(0)));
  }
  return instance;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await runStudioCli();
