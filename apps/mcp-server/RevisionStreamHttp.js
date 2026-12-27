import * as z from 'zod/v4';
import { sceneRevisionInputSchema } from '../../application/scene/SceneRevisionContract.js';
import { onWorldRevision, readWorldRevisions } from '../../modules/world/runtime/WorldRevisions.js';

const request = sceneRevisionInputSchema.extend({worldSessionId:z.uuid()});
const active = new WeakMap();
const reject = (res,status,code) => res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify({error:code}));

// A transport for the existing cursor contract, not a second source of world state.
export async function handleRevisionStream(req,res,authorize,manager,shutdownSignal) {
  if (req.url !== '/world-events') return false;
  if (req.method !== 'POST') { reject(res,405,'METHOD_NOT_ALLOWED'); return true; }
  const {owner,body} = await authorize(req,{bodyLimit:2048});
  if (shutdownSignal?.aborted) { reject(res,503,'SESSION_CLOSED'); return true; }
  if (req.headers['x-agentscape-project'] !== undefined) { reject(res,403,'FORBIDDEN'); return true; }
  const parsed = request.safeParse(body);
  if (!parsed.success) { reject(res,400,'INVALID_ARGUMENTS'); return true; }
  const {worldSessionId,after,limit} = parsed.data;
  let session;
  try { session = manager.get(owner,worldSessionId); }
  catch { reject(res,404,'SESSION_NOT_FOUND'); return true; }
  const {host} = session, {world} = host;
  if (host.closed || world.disposed) { reject(res,404,'SESSION_NOT_FOUND'); return true; }
  if (world.faultCode) { reject(res,409,'PROJECT_RUNTIME_QUARANTINED'); return true; }
  if ((active.get(world) ?? 0) >= 8) { reject(res,429,'REVISION_STREAM_LIMIT'); return true; }
  if (res.destroyed) return true;

  active.set(world,(active.get(world) ?? 0)+1);
  let cursor = after, first = true, blocked = false, closed = false, scheduled;
  const schedule = () => {
    if (!closed && !blocked && !scheduled) scheduled = setImmediate(flush);
  };
  function flush() {
    scheduled = undefined;
    if (closed || blocked) return;
    if (session.closing || host.closed || world.disposed) return end('SESSION_CLOSED');
    if (world.faultCode) return end('PROJECT_RUNTIME_QUARANTINED');
    const page = readWorldRevisions(world,worldSessionId,cursor,limit);
    if (first || page.status === 'snapshot-required' || page.revisions.length) {
      first = false;
      cursor = page.cursor;
      blocked = !res.write(JSON.stringify(page)+'\n');
      if (page.hasMore) schedule();
    }
  }
  const drain = () => { blocked = false; schedule(); };
  const hostClosed = () => end('SESSION_CLOSED');
  const unsubscribe = onWorldRevision(world,schedule);
  const offFault = world.events.on('world.quarantined',() => end('PROJECT_RUNTIME_QUARANTINED'));
  // Heartbeats do not read state or extend the session TTL. A stuck consumer
  // holds at most the HTTP high-water mark, never a per-client revision queue.
  const heartbeat = setInterval(() => {
    if (blocked) { cleanup(); res.destroy(); }
    else blocked = !res.write('\n');
  },20000);
  heartbeat.unref();
  function cleanup() {
    if (closed) return;
    closed = true;
    clearImmediate(scheduled);
    clearInterval(heartbeat);
    unsubscribe(); offFault();
    host.shutdown.signal.removeEventListener('abort',hostClosed);
    shutdownSignal?.removeEventListener('abort',hostClosed);
    res.off('drain',drain);
    res.off('close',cleanup);
    active.set(world,active.get(world)-1);
  }
  function end(code) {
    if (closed) return;
    cleanup();
    if (blocked) res.destroy();
    else res.end(JSON.stringify({error:code})+'\n');
  }
  host.shutdown.signal.addEventListener('abort',hostClosed,{once:true});
  shutdownSignal?.addEventListener('abort',hostClosed,{once:true});
  res.once('close',cleanup);
  res.on('drain',drain);
  res.writeHead(200,{'content-type':'application/x-ndjson; charset=utf-8','cache-control':'no-store, no-transform','x-accel-buffering':'no'});
  flush(); // Attach and take the initial journal page in one synchronous turn.
  return true;
}
