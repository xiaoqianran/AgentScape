import { expect, it, vi } from 'vitest';
import { Group } from 'three';
import { VisualChunkStream } from '../../modules/rendering/spatial/VisualChunkStream.js';

it('keeps cancelled loads inside the concurrency budget and releases stale results once', async () => {
  const parent = new Group();
  const requests = [];
  const release = vi.fn();
  const stream = new VisualChunkStream({ parent, release, concurrency: 1,
    load: (key, signal) => new Promise(resolve => requests.push({ key, signal, resolve })) });
  stream.update(['west', 'east']);
  stream.update(['east']);
  stream.update(['west', 'east']);
  expect(requests).toHaveLength(1);
  expect(requests[0].signal.aborted).toBe(true);
  const stale = new Group();
  requests[0].resolve(stale);
  await Promise.resolve();
  expect(release).toHaveBeenCalledWith(stale);
  expect(parent.children).toHaveLength(0);
  stream.update(['east']);
  const east = new Group();
  requests[1].resolve(east);
  await Promise.resolve();
  expect(parent.children).toEqual([east]);
  stream.update(['north']);
  stream.dispose();
  stream.dispose();
  requests[2].resolve(new Group());
  await Promise.resolve();
  stream.update(['north']);
  expect(requests).toHaveLength(3);
  expect(parent.children).toHaveLength(0);
  expect(release).toHaveBeenCalledTimes(3);
});

it('reports failures once per visit and permits loading on re-entry', async () => {
  const onError = vi.fn();
  const load = vi.fn().mockRejectedValueOnce(Error('decode')).mockResolvedValue(new Group());
  const stream = new VisualChunkStream({ parent: new Group(), load, release: vi.fn(), onError });
  stream.update([1]);
  await Promise.resolve();
  stream.update([1]);
  expect(load).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledTimes(1);
  stream.update([]);
  stream.update([1]);
  await Promise.resolve();
  expect(stream.parent.children).toHaveLength(1);
  stream.dispose();
});

it('keeps boundary chunks without allocating unvisited neighbors', async () => {
  const load = vi.fn(() => Promise.resolve(new Group()));
  const release = vi.fn();
  const stream = new VisualChunkStream({ parent: new Group(), load, release });
  stream.update(['west']);
  stream.update([], ['west', 'east']);
  await Promise.resolve();
  stream.update(['west'], ['east']);
  expect(load).toHaveBeenCalledTimes(1);
  expect(stream.parent.children).toHaveLength(1);
  stream.update([], ['east']);
  expect(release).toHaveBeenCalledTimes(1);
  stream.dispose();
});
