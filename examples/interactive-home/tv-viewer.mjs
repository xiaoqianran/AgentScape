// Install only in a trusted Home page. No actor identity, authoring controls or grant crosses this bridge.
const ids = ['tv-a', 'tv-b'];
export async function bindHomeTVs(page, {origin, capture}) {
  if (new URL(origin).origin !== origin || ids.some(id => typeof capture?.[id] !== 'function'))
    throw new TypeError('Expected two host-bound TV endpoints');
  const allowed = frame => !page.isClosed() && frame === page.mainFrame()
    && new URL(frame.url()).origin === origin && new URL(frame.url()).pathname === '/desk.html';
  const epochs = new Map(ids.map(id => [id, 0]));
  await page.exposeBinding('homeTVFrame', async ({frame}, id) => {
    if (!allowed(frame) || !epochs.has(id)) throw Error('HOME_TV_UNAVAILABLE');
    const epoch = epochs.get(id), url = frame.url();
    try {
      const blob = await capture[id](), bytes = new Uint8Array(await blob.arrayBuffer());
      if (blob.type !== 'image/png' || bytes.length > 1048576 || !allowed(frame) ||
          url !== frame.url() || epochs.get(id) !== epoch) throw Error();
      return Array.from(bytes);
    } catch { throw Error('HOME_TV_UNAVAILABLE'); }
  });
  // Call after revoking in the host. Remove already shown texture; do not fetch a new frame.
  return async function clear(id) {
    if (!epochs.has(id)) throw TypeError('Unknown TV');
    epochs.set(id, epochs.get(id) + 1);
    if (allowed(page.mainFrame())) await page.evaluate(id =>
      dispatchEvent(new CustomEvent('home-tv-unavailable', {detail:id})), id);
  };
}
