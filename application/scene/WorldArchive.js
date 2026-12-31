import { WORLD_BLOCK_BYTES, checkHash, checkCancelled, worldStorageError } from './WorldStorage.js';

const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
const MAGIC = encoder.encode('ASWORLD1');
const u32 = value => { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, value); return bytes; };
const sameRef = (a, b) => !!a && a.hash === b.hash && a.bytes === b.bytes && a.kind === b.kind;
function assertRef(ref) {
  checkHash(ref?.hash);
  if (!Number.isSafeInteger(ref.bytes) || ref.bytes < 0 || ref.bytes > WORLD_BLOCK_BYTES) throw worldStorageError('WORLD_BLOCK_BUDGET');
  if (ref.kind !== undefined && typeof ref.kind !== 'string') throw worldStorageError('WORLD_NODE_INVALID');
}

/** Index a base graph via verified metadata; raw shared blocks are verified
 * only when needed by the final imported graph, avoiding a full base download. */
async function indexBase(storage, root, options) {
  const refs = new Map(), pending = [root];
  while (pending.length) {
    checkCancelled(options.signal);
    const ref = pending.pop(); assertRef(ref);
    if (refs.has(ref.hash)) {
      if (!sameRef(refs.get(ref.hash), ref)) throw worldStorageError('WORLD_DEPENDENCY_INVALID');
      continue;
    }
    refs.set(ref.hash, ref);
    if (ref.kind) pending.push(...(await storage.node(ref, options)).refs);
  }
  return refs;
}

/** Uncompressed framed content blocks. No filenames, links, executable code or decompression. */
export async function exportWorldArchive(storage, root, writer, { linked = false, baseRoot, signal } = {}) {
  if (!writer?.write) throw new TypeError('A backpressured binary writer is required');
  if (linked && baseRoot !== undefined) throw worldStorageError('WORLD_DELTA_OPTIONS');
  const base = baseRoot === undefined ? null : await indexBase(storage, baseRoot, { signal });
  const header = encoder.encode(JSON.stringify({ schema: 'agentscape.world-package', version: base ? 2 : 1, root, linked,
    ...(base ? { baseRoot } : {}) }));
  if (header.length > 4096) throw worldStorageError('WORLD_HEADER_BUDGET');
  const write = async bytes => { checkCancelled(signal); await writer.write(bytes); };
  await write(MAGIC); await write(u32(header.length)); await write(header);
  const pending = [root], visited = new Set();
  while (!linked && pending.length) {
    const ref = pending.pop();
    if (visited.has(ref.hash) || sameRef(base?.get(ref.hash), ref)) continue;
    visited.add(ref.hash);
    const { bytes, node } = ref.kind
      ? await storage.readNode(ref, { signal })
      : { bytes: await storage.read(ref, { signal }), node: null };
    const descriptor = encoder.encode(JSON.stringify(ref));
    if (descriptor.length > 4096) throw worldStorageError('WORLD_HEADER_BUDGET');
    await write(u32(descriptor.length)); await write(descriptor); await write(bytes);
    if (node) pending.push(...node.refs);
  }
  await write(u32(0));
  return { root, blocks: visited.size, linked, ...(base ? { baseRoot } : {}) };
}

class Reader {
  constructor(source, signal) { this.source = source[Symbol.asyncIterator](); this.signal = signal; this.chunk = new Uint8Array(); this.offset = 0; }
  async take(length) {
    if (length > WORLD_BLOCK_BYTES) throw worldStorageError('WORLD_BLOCK_BUDGET');
    const result = new Uint8Array(length); let written = 0;
    while (written < length) {
      checkCancelled(this.signal);
      if (this.offset === this.chunk.length) {
        const item = await this.source.next();
        if (item.done) throw worldStorageError('WORLD_TRUNCATED');
        if (!(item.value instanceof Uint8Array) || item.value.length > WORLD_BLOCK_BYTES || !item.value.length) throw worldStorageError('WORLD_SOURCE_CHUNK_BUDGET');
        this.chunk = item.value; this.offset = 0;
      }
      const take = Math.min(length - written, this.chunk.length - this.offset);
      result.set(this.chunk.subarray(this.offset, this.offset + take), written); written += take; this.offset += take;
    }
    return result;
  }
  async number() { return new DataView((await this.take(4)).buffer).getUint32(0); }
  async json(length) {
    if (!length || length > 4096) throw worldStorageError('WORLD_HEADER_BUDGET');
    try { return JSON.parse(decoder.decode(await this.take(length))); }
    catch (error) { if (error.code) throw error; throw worldStorageError('WORLD_HEADER_INVALID'); }
  }
  async end() { if (this.offset !== this.chunk.length || !(await this.source.next()).done) throw worldStorageError('WORLD_TRAILING_BYTES'); }
}

/** Writes immutable blocks only. Caller publishes the returned root after semantic validation/commit. */
export async function importWorldArchive(storage, source, { signal } = {}) {
  const reader = new Reader(source, signal);
  try {
    if (decoder.decode(await reader.take(8)) !== 'ASWORLD1') throw worldStorageError('WORLD_FORMAT_UNSUPPORTED');
    const header = await reader.json(await reader.number());
    if (header.schema !== 'agentscape.world-package' || ![1, 2].includes(header.version) || typeof header.linked !== 'boolean')
      throw worldStorageError('WORLD_VERSION_UNSUPPORTED');
    if (header.version === 2 ? header.linked || !header.baseRoot : header.baseRoot !== undefined)
      throw worldStorageError('WORLD_DELTA_OPTIONS');
    assertRef(header.root);
    const base = header.version === 2 ? await indexBase(storage, header.baseRoot, { signal }) : null;
    const received = new Map();
    while (true) {
      const length = await reader.number(); if (!length) break;
      if (header.linked) throw worldStorageError('WORLD_LINKED_PAYLOAD');
      const ref = await reader.json(length); assertRef(ref);
      if (received.has(ref.hash)) throw worldStorageError('WORLD_DUPLICATE_BLOCK');
      const bytes = await reader.take(ref.bytes);
      // Verify SHA and await the immutable backend write before accepting the
      // next frame. No archive-wide buffer or second raw ingress pass.
      await storage.put(bytes, { signal, expectedHash: ref.hash });
      received.set(ref.hash,ref);
    }
    await reader.end();
    // Verify every graph edge. Newly received raw blocks already passed SHA
    // verification at ingress. Only verified immutable-write backends may skip
    // readback; cached/linked raw blocks must be read now.
    // Every subsequent resource read still verifies the actual stored bytes.
    const pending = [header.root], checked = new Map(); let used = 0;
    while (pending.length) {
      const ref = pending.pop(); assertRef(ref);
      if(checked.has(ref.hash)){
        if(!sameRef(checked.get(ref.hash),ref))throw worldStorageError('WORLD_DEPENDENCY_INVALID');
        continue;
      }
      const transferred=received.get(ref.hash);
      if(transferred&&!sameRef(transferred,ref))throw worldStorageError('WORLD_DEPENDENCY_INVALID');
      if (!header.linked && !transferred && !sameRef(base?.get(ref.hash), ref)) throw worldStorageError('WORLD_DEPENDENCY_MISSING');
      if (transferred) used++;
      checked.set(ref.hash,ref);
      if (ref.kind) pending.push(...(await storage.node(ref, { signal })).refs);
      else if(!transferred||!storage.verifiedWrites)await storage.read(ref, { signal });
    }
    if (!header.linked && used !== received.size) throw worldStorageError('WORLD_UNREFERENCED_BLOCK');
    return header;
  } finally { await reader.source.return?.(); }
}
