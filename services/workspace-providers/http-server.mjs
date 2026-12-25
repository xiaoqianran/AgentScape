// A single-process screen backend. Expose only through a deployment-owned authenticating proxy.
// No URLs, HTML, command strings or shell can be supplied by a remote client.
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {openWorkspace, validWorkspaceText, validWorkspaceKey} from '../../sdk/extras/workspace.js';

const fail = status => Object.assign(new Error('Workspace request rejected'), {status});
async function readBody(req, allowed) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw fail(415);
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > 1024) throw fail(413);
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail(400); }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !allowed.includes(k))) throw fail(400);
  return value;
}

// authenticate(req) returns {owner, input} or null. Owner is server-established, never supplied in JSON.
export function createScreenServer(provider, {authenticate, maxSessions = 8, ttlMs = 60000} = {}) {
  if (typeof authenticate !== 'function' || !Number.isSafeInteger(maxSessions) || maxSessions < 1 ||
      !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 2147483647) throw new TypeError('Invalid screen server options');
  const sessions = new Map(), openings = new Map(), closing = new Set(), failedCloses = [];
  let stopped = false, stopping;
  async function closeScreen(screen) {
    try { await screen.close(); }
    // A failed close does not prove the resource was released. Keep its slot charged.
    catch (error) { failedCloses.push(error); throw error; }
  }
  function release(id) {
    const entry = sessions.get(id);
    if (!entry) return Promise.resolve();
    sessions.delete(id); clearTimeout(entry.timer);
    const work = closeScreen(entry.screen).finally(() => closing.delete(work));
    closing.add(work);
    return work;
  }
  const server = createServer({requestTimeout:10000,headersTimeout:10000}, async (req,res) => {
    res.setHeader('cache-control','no-store'); res.setHeader('x-content-type-options','nosniff');
    const send = (status, body, type) => { res.writeHead(status, type ? {'content-type':type} : {}); res.end(body); };
    try {
      if (stopped) throw fail(503);
      const grant = await authenticate(req);
      if (!grant || typeof grant.owner !== 'string' || !grant.owner) throw fail(401);
      if (req.url === '/screens' && req.method === 'POST') {
        const options = await readBody(req,['width','height','input']);
        if (options.input === true && grant.input !== true) throw fail(403);
        if (Object.entries(options).some(([k,v]) => k === 'input' ? typeof v !== 'boolean' :
            !Number.isSafeInteger(v) || v < 1 || v > 4096)) throw fail(400);
        if (stopped || res.destroyed) throw fail(503);
        if (sessions.size + openings.size + closing.size + failedCloses.length >= maxSessions) throw fail(429);
        const ctl = new AbortController(), done = Promise.withResolvers(); openings.set(ctl,done.promise);
        const abort = () => { if (!res.writableEnded) ctl.abort(); };
        res.once('close',abort);
        try {
          const screen = await openWorkspace(provider,{...options,signal:ctl.signal});
          if (stopped || res.destroyed || ctl.signal.aborted) { await closeScreen(screen); throw fail(503); }
          const id = randomUUID(), timer = setTimeout(() => { release(id).catch(()=>{}); }, ttlMs);
          timer.unref(); sessions.set(id,{owner:grant.owner,input:options.input===true,screen,timer,busy:false});
          send(201,JSON.stringify({id}),'application/json');
        } finally {openings.delete(ctl);done.resolve();res.off('close',abort);}
        return;
      }
      const match = /^\/screens\/([\w-]{1,128})(?:\/(frame|click|text|press))?$/.exec(req.url);
      const id = match?.[1], verb = match?.[2], entry = sessions.get(id);
      if (!entry || entry.owner !== grant.owner) throw fail(404);
      if (!verb && req.method === 'DELETE') {await release(id);return send(204);}
      if (entry.busy) throw fail(409);
      entry.busy = true;
      const ctl = new AbortController(), abort = () => ctl.abort();
      res.once('close',abort);
      try {
        if (verb === 'frame' && req.method === 'GET') {
          const frame = await entry.screen.capture(ctl.signal);
          return send(200, Buffer.from(await frame.arrayBuffer()), 'image/png');
        }
        if ((verb === 'text' || verb === 'press') && req.method === 'POST') {
          if (!entry.input || grant.input !== true) throw fail(403);
          if (typeof entry.screen[verb] !== 'function') throw fail(405);
          const {value} = await readBody(req,['value']);
          if (!(verb === 'text' ? validWorkspaceText : validWorkspaceKey)(value)) throw fail(400);
          await entry.screen[verb](value,ctl.signal); return send(204);
        }
        if (verb === 'click' && req.method === 'POST') {
          if (!entry.input || grant.input !== true) throw fail(403);
          const point = await readBody(req,['x','y']);
          if (![point.x,point.y].every(Number.isSafeInteger) || point.x<0 || point.y<0 ||
              point.x>=entry.screen.width || point.y>=entry.screen.height) throw fail(400);
          await entry.screen.click(point,ctl.signal); return send(204);
        }
        throw fail(405);
      } finally {entry.busy=false;res.off('close',abort);}
    } catch (error) {if (!res.headersSent && !res.destroyed) send(error.status || 500);}
  });
  return { server, close() {
    if (!stopping) {
      stopped = true;
      for (const ctl of openings.keys()) ctl.abort();
      const drained = server.listening ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
      for (const id of sessions.keys()) release(id);
      stopping = Promise.allSettled([drained,...openings.values(),...closing]).then(() => {
        if (failedCloses.length) throw new AggregateError(failedCloses,'Workspace cleanup failed');
      });
      server.closeAllConnections();
    }
    return stopping;
  } };
}
