#!/usr/bin/env node
import { stat, readFile, realpath } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, relative, isAbsolute, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const loopbackHosts=new Set(['127.0.0.1','localhost','::1','[::1]']);
const localRequest=request=>{
  try{
    const url=new URL('http://'+request.headers.host);
    return loopbackHosts.has(url.hostname)&&!url.username&&!url.password&&url.pathname==='/';
  }catch{return false;}
};

const inside=(root,file)=>{
  const path=relative(root,file);
  return path!=='..'&&!path.startsWith('..'+sep)&&!isAbsolute(path);
};

// Only generated, byte-identical legacy aliases are accepted. The exact allowlist
// avoids turning the standalone host into a generic path-rewrite service.
export const studioAssetAliasRules = Object.freeze({
  '/assets/player-anime.glb': /^\/assets\/player-anime-[A-Za-z0-9_-]{8}\.glb$/,
  '/assets/player-motion-library.glb': /^\/assets\/player-motion-library-[A-Za-z0-9_-]{8}\.glb$/,
  '/basis/basis_transcoder.wasm': /^\/assets\/basis_transcoder-[A-Za-z0-9_-]{8}\.wasm$/
});
export const studioAssetAliasManifest = 'asset-aliases.json';

async function readAssetAliases(root){
  let manifest;
  try{manifest=JSON.parse(await readFile(resolve(root,studioAssetAliasManifest),'utf8'));}
  catch(error){if(error.code==='ENOENT')return new Map();throw error;}
  const rules=Object.entries(studioAssetAliasRules);
  if(!manifest||typeof manifest!=='object'||Object.keys(manifest).length!==rules.length||
    rules.some(([alias,pattern])=>typeof manifest[alias]!=='string'||!pattern.test(manifest[alias])))
    throw new Error('INVALID_STUDIO_ASSET_ALIASES');
  return new Map(rules.map(([alias])=>[alias,manifest[alias]]));
}

export async function startStudio({ host = '127.0.0.1', port = 4173,
  siteRoot = fileURLToPath(new URL('./site/', import.meta.url)), worldsDir = null,
  runtimeModule = null } = {}) {
  if(host==='[::1]')host='::1';
  if (!Number.isInteger(Number(port)) || Number(port) < 0 || Number(port) > 65535) {
    throw new Error('Port must be an integer between 0 and 65535');
  }
  const root = await realpath(siteRoot);
  const assetAliases = await readAssetAliases(root);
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
    const route = request.url?.split('?', 1)[0];
    if (route === '/api/capabilities' || route === '/api/capabilities/health') {
      if (!['GET','HEAD'].includes(request.method)) {
        response.writeHead(405,{Allow:'GET, HEAD'}).end();return;
      }
      const capabilities = route.endsWith('/health')
        ? {agent:{state:'unconfigured'},'asset.compile':{state:'unconfigured'}}
        : {agent:{available:false},'asset.compile':{available:false}};
      const body=JSON.stringify({hostMode:'standalone',capabilities});
      response.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      response.end(request.method==='HEAD'?undefined:body);return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      let file = resolve(root, (assetAliases.get(pathname) || pathname).replace(/^\/+/, ''));
      if (!inside(root,file)) {
        response.writeHead(403).end();
        return;
      }
      if (pathname.endsWith('/') || (await stat(file)).isDirectory()) file=resolve(file,'index.html');
      file=await realpath(file);
      if(!inside(root,file)){response.writeHead(403).end();return;}
      const info=await stat(file);
      if (!info.isFile()) throw Object.assign(new Error('Missing file'), { code: 'ENOENT' });
      response.writeHead(200, {
        'Content-Type': types[extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': info.size, 'X-Content-Type-Options': 'nosniff'
      });
      if (request.method === 'HEAD') response.end();
      else await pipeline(createReadStream(file),response);
    } catch (error) {
      if(response.headersSent||response.destroyed){response.destroy();return;}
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
