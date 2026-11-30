import { afterEach, expect, it, vi } from 'vitest';
import { AssetCompiler } from '../../modules/asset/production/compiler/AssetCompiler.js';

afterEach(() => vi.unstubAllGlobals());

it('cancels before parsing visual bytes or retrieving a remote asset', async () => {
  const compiler = new AssetCompiler();
  const signal = AbortSignal.abort();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await expect(compiler.compileVisual({ bytes: new Uint8Array(), signal })).rejects.toMatchObject({ name: 'AbortError' });
  await expect(compiler.compile({ url: 'https://example.invalid/model.glb', signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).not.toHaveBeenCalled();
});

it('forwards cancellation to the download and stops after an in-flight pass', async () => {
  const controller = new AbortController();
  const fetch = vi.fn(async () => new Response(new Uint8Array([1])));
  vi.stubGlobal('fetch', fetch);
  const store = { put: vi.fn() };
  const compiler = new AssetCompiler({ store });
  const next = { run: vi.fn() };
  compiler.passes = [{ async run(context) { controller.abort(); return context; } }, next];
  await expect(compiler.compile({ url: 'https://example.invalid/model.glb', signal: controller.signal }))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch.mock.calls[0][1].signal).toBe(controller.signal);
  expect(next.run).not.toHaveBeenCalled();
  expect(store.put).not.toHaveBeenCalled();
});
