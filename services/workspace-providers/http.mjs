// Host-side transport. A browser/scene never receives these credentials or a service URL.
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const LIMIT = 32 * 1024 * 1024;
async function bounded(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel(); throw new RangeError('Workspace response too large');
  }
  const chunks = []; let size = 0;
  for await (const chunk of response.body ?? []) {
    if ((size += chunk.length) > limit) throw new RangeError('Workspace response too large');
    chunks.push(chunk);
  }
  return new Blob(chunks, {type: response.headers.get('content-type') || ''});
}
export function httpScreenTransport(endpoint, {token, modalProxy, timeoutMs = 10000} = {}) {
  const base = new URL(endpoint);
  if (base.username || base.password || base.search || base.hash ||
      (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['127.0.0.1','[::1]'].includes(base.hostname))))
    throw new TypeError('Use HTTPS or a literal loopback HTTP endpoint');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 120000 ||
      typeof token !== 'string' || !token.trim()) throw new TypeError('Host token and bounded timeout required');
  const headers = {authorization: 'Bearer ' + token};
  if (modalProxy !== undefined) {
    if (typeof modalProxy.key !== 'string' || !modalProxy.key || typeof modalProxy.secret !== 'string' || !modalProxy.secret)
      throw new TypeError('Both Modal proxy credentials required');
    headers['Modal-Key'] = modalProxy.key;
    headers['Modal-Secret'] = modalProxy.secret;
  }
  const route = key => {
    if (typeof key !== 'string' || !idPattern.test(key)) throw new TypeError('Invalid workspace session ID');
    return '/screens/' + key;
  };
  async function request(method, path, data, signal, limit) {
    const deadline = AbortSignal.timeout(timeoutMs);
    const response = await fetch(base.href.replace(/\/$/, '') + path, {
      method, signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      redirect: 'error', headers: data === undefined ? headers : {...headers, 'content-type':'application/json'},
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    // Expired/already-closed sessions are gone from this caller's view. A foreign
    // key returns the same 404 and the service never touches that owner's session.
    if (method==='DELETE' && response.status===404) { await response.body?.cancel(); return; }
    if (!response.ok) { await response.body?.cancel(); throw new Error('Workspace request failed: HTTP ' + response.status); }
    return bounded(response, limit);
  }
  return {
    async createScreen(options, signal) {
      const blob = await request('POST','/screens',options,signal,1024);
      const {id} = JSON.parse(await blob.text());
      if (typeof id !== 'string' || !idPattern.test(id)) throw new TypeError('Invalid workspace session response');
      return id;
    },
    readFrame: (key,signal) => request('GET',route(key)+'/frame',undefined,signal,LIMIT),
    click: async (key,pixel,signal) => { await request('POST',route(key)+'/click',pixel,signal,0); },
    text: async (key,value,signal) => { await request('POST',route(key)+'/text',{value},signal,0); },
    press: async (key,value,signal) => { await request('POST',route(key)+'/press',{value},signal,0); },
    closeScreen: async key => { await request('DELETE',route(key),undefined,undefined,0); },
  };
}
