import { IncrementalSha256 } from '../../modules/artifact/IncrementalSha256.js';

export const WORLD_BLOCK_BYTES = 1024 * 1024;
const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
export const worldStorageError = code => Object.assign(new Error(code), { code });
export function checkHash(hash) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw worldStorageError('WORLD_HASH_INVALID');
  return hash;
}
export function hashBytes(bytes, createDigest = () => new IncrementalSha256()) {
  const digest = createDigest();
  digest.update(bytes);
  return digest.digestHex();
}
/** Native one-shot hashing for bounded blocks when available. Whole-resource
 * hashes remain incremental and the digest/address format is unchanged.
 */
export async function hashBlockBytes(bytes, createDigest) {
  if (!createDigest && globalThis.crypto?.subtle && !(typeof SharedArrayBuffer !== 'undefined' && bytes.buffer instanceof SharedArrayBuffer)) {
    const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,'0')).join('');
  }
  return hashBytes(bytes,createDigest);
}
export function checkCancelled(signal) { if (signal?.aborted) throw worldStorageError('WORLD_CANCELLED'); }

/** Immutable content-addressed blocks. Backend owns durable bytes, never a world/entity cache. */
export class WorldStorage {
  // Proofs are keyed by the immutable resource index's SHA, not mutable file
  // names or asset IDs. Every future block read still checks its own SHA.
  #verifiedResources=new Set();
  constructor(backend) {
    if (!backend?.read || !backend?.write) throw new TypeError('WorldStorage requires a block backend');
    this.backend = backend;
    // Only host-selected backends with verified, immutable writes may avoid raw readback.
    this.verifiedWrites=backend.verifiedWrites===true;
    // Node backends can supply native incremental SHA-256 without pulling
    // node:crypto into the browser or changing the content-address format.
    this.createDigest = () => backend.createDigest?.() ?? new IncrementalSha256();
    this.hashBlockBytes = bytes => hashBlockBytes(bytes,backend.createDigest ? this.createDigest : undefined);
  }
  hashBytes(bytes) { return hashBytes(bytes, this.createDigest); }
  async put(bytes, { signal, expectedHash } = {}) {
    checkCancelled(signal);
    if (!(bytes instanceof Uint8Array) || bytes.length > WORLD_BLOCK_BYTES) throw worldStorageError('WORLD_BLOCK_BUDGET');
    const hash = await this.hashBlockBytes(bytes);
    checkCancelled(signal);
    if (expectedHash !== undefined && hash !== checkHash(expectedHash)) throw worldStorageError('WORLD_INTEGRITY_MISMATCH');
    await this.backend.write(hash, bytes);
    checkCancelled(signal);
    return { hash, bytes: bytes.length };
  }
  async read(ref, { signal } = {}) {
    checkCancelled(signal); checkHash(ref?.hash);
    if (!Number.isSafeInteger(ref.bytes) || ref.bytes < 0 || ref.bytes > WORLD_BLOCK_BYTES) throw worldStorageError('WORLD_BLOCK_BUDGET');
    const bytes = await this.backend.read(ref.hash, ref.bytes);
    checkCancelled(signal);
    if (!(bytes instanceof Uint8Array) || bytes.length !== ref.bytes || await this.hashBlockBytes(bytes) !== ref.hash) throw worldStorageError('WORLD_INTEGRITY_MISMATCH');
    checkCancelled(signal);
    return bytes;
  }
  async putNode(kind, data, refs = [], options = {}) {
    return { ...await this.put(encoder.encode(JSON.stringify({ kind, data, refs })), options), kind };
  }
  async node(ref, options = {}) { return (await this.readNode(ref, options)).node; }
  /** Return verified bytes and their validated node in one backend read. */
  async readNode(ref, options = {}) {
    let bytes, node;
    try { bytes = await this.read(ref, options); node = JSON.parse(decoder.decode(bytes)); }
    catch (error) { if (error.code) throw error; throw worldStorageError('WORLD_NODE_INVALID'); }
    if (!node || node.kind !== ref.kind || !Array.isArray(node.refs) || node.refs.length > 2048) throw worldStorageError('WORLD_NODE_INVALID');
    for (const link of node.refs) {
      checkHash(link?.hash);
      if (!Number.isSafeInteger(link.bytes) || link.bytes < 0 || link.bytes > WORLD_BLOCK_BYTES) throw worldStorageError('WORLD_BLOCK_BUDGET');
    }
    return { bytes, node };
  }
  /** Page list is immutable; newest page points to its predecessor. No unbounded root index. */
  async writePages(kind, items, { pageSize = 128, signal } = {}) {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1024) throw worldStorageError('WORLD_PAGE_BUDGET');
    let previous = null, count = 0, page = [];
    const flush = async () => {
      const refs = [...page.flatMap(item => item.resource ? [item.resource] : []), ...(previous ? [previous] : [])];
      previous = await this.putNode(kind, { items: page, previous, count }, refs, { signal });
      page = [];
    };
    for await (const item of items) {
      checkCancelled(signal); page.push(item); count++;
      if (page.length === pageSize) await flush();
    }
    if (page.length) await flush();
    return previous;
  }
  async *pages(ref, kind, options = {}) {
    const visited = new Set();
    while (ref) {
      if (ref.kind !== kind || visited.has(ref.hash)) throw worldStorageError('WORLD_PAGE_INVALID');
      visited.add(ref.hash);
      const node = await this.node(ref, options), { items, previous } = node.data || {};
      if (!Array.isArray(items) || items.length > 1024 || JSON.stringify(node.refs) !== JSON.stringify([...items.flatMap(item => item.resource ? [item.resource] : []), ...(previous ? [previous] : [])])) throw worldStorageError('WORLD_PAGE_INVALID');
      yield items; ref = previous;
    }
  }
  /** Consumes bounded chunks with backpressure. Large producer chunks are rejected before copying. */
  async putResource(source, { format = 'application/octet-stream', signal, preserveChunks = false } = {}) {
    const digest = this.createDigest(), buffer = preserveChunks ? null : new Uint8Array(WORLD_BLOCK_BYTES);
    let size = 0, previous = null, blocks = [], used = 0;
    const flushIndex = async () => {
      const refs = [...blocks, ...(previous ? [previous] : [])];
      previous = await this.putNode('resource-blocks', { blocks, previous }, refs, { signal }); blocks = [];
    };
    const putBlock = async chunk => {
      blocks.push(await this.put(chunk, { signal }));
      if (blocks.length === 128) await flushIndex();
    };
    const flushBlock = async () => {
      await putBlock(buffer.subarray(0, used)); used = 0;
    };
    for await (const chunk of source) {
      checkCancelled(signal);
      if (!(chunk instanceof Uint8Array) || chunk.length > WORLD_BLOCK_BYTES) throw worldStorageError('WORLD_SOURCE_CHUNK_BUDGET');
      digest.update(chunk); size += chunk.length;
      if (!Number.isSafeInteger(size)) throw worldStorageError('WORLD_SIZE_INVALID');
      // An explicit producer can align blocks to independently reusable binary
      // sections (e.g. embedded image bufferViews). Otherwise retain the
      // fixed-size canonical chunker, independent of producer chunk lengths.
      if (preserveChunks) {
        if (chunk.length) await putBlock(chunk);
        continue;
      }
      let offset = 0;
      while (offset < chunk.length) {
        const take = Math.min(chunk.length - offset, buffer.length - used);
        buffer.set(chunk.subarray(offset, offset + take), used); used += take; offset += take;
        if (used === buffer.length) await flushBlock();
      }
    }
    if (used) await flushBlock();
    if (blocks.length) await flushIndex();
    return this.putNode('resource', { sha256: digest.digestHex(), size, format, blocks: previous }, previous ? [previous] : [], { signal });
  }
  async describeResource(ref,options={}) {
    if (ref?.kind!=='resource') throw worldStorageError('WORLD_RESOURCE_INVALID');
    const {data}=await this.node(ref,options);
    checkHash(data.sha256);
    if (!Number.isSafeInteger(data.size) || data.size<0 || typeof data.format!=='string' || !data.format) throw worldStorageError('WORLD_RESOURCE_INVALID');
    return {sha256:data.sha256,byteLength:data.size,mediaType:data.format};
  }
  /** Verify the complete resource index and calculate page spans without reading binary blocks. */
  async #resourceIndex(ref, options) {
    if (ref?.kind !== 'resource') throw worldStorageError('WORLD_RESOURCE_INVALID');
    const { data, refs } = await this.node(ref, options);
    if (!data || JSON.stringify(refs) !== JSON.stringify(data.blocks ? [data.blocks] : [])) throw worldStorageError('WORLD_RESOURCE_INVALID');
    checkHash(data.sha256);
    if (!Number.isSafeInteger(data.size) || data.size < 0) throw worldStorageError('WORLD_SIZE_INVALID');
    // Keep one small descriptor per index page, never all resource blocks.
    const pages = [], seen = new Set(); let index = data.blocks, size = 0;
    while (index) {
      if (index.kind !== 'resource-blocks' || seen.has(index.hash)) throw worldStorageError('WORLD_RESOURCE_INVALID');
      seen.add(index.hash);
      const node = await this.node(index, options), { blocks, previous } = node.data || {};
      if (!Array.isArray(blocks) || !blocks.length || blocks.length > 128 ||
          blocks.some(block => block.bytes === 0 || block.kind !== undefined) ||
          JSON.stringify(node.refs) !== JSON.stringify([...blocks, ...(previous ? [previous] : [])]))
        throw worldStorageError('WORLD_RESOURCE_INVALID');
      const length = blocks.reduce((total, block) => total + block.bytes, 0);
      size += length;
      if (!Number.isSafeInteger(size) || size > data.size) throw worldStorageError('WORLD_SIZE_MISMATCH');
      pages.push({ ref: index, length }); index = previous;
    }
    if (size !== data.size) throw worldStorageError('WORLD_RESOURCE_INTEGRITY');
    return { data, pages: pages.reverse() };
  }
  /** Verify every block as it is read. Verify the ordered whole resource once
   * per content-addressed index; immutable verified indexes and block hashes
   * prove the same byte sequence on subsequent full reads.
   */
  async *resource(ref, options = {}) {
    const { data, pages } = await this.#resourceIndex(ref, options);
    const digest = this.#verifiedResources.has(ref.hash)?null:this.createDigest();
    for (const page of pages) {
      const node = await this.node(page.ref, options);
      for (const block of node.data.blocks) {
        const bytes = await this.read(block, options);
        digest?.update(bytes); yield bytes;
      }
    }
    if(digest){
      if(digest.digestHex()!==data.sha256)throw worldStorageError('WORLD_RESOURCE_INTEGRITY');
      checkCancelled(options.signal);
      this.#verifiedResources.add(ref.hash);
    }
  }
  /** Byte range [start,endExclusive). The resource index and fetched blocks are
   * content-verified; a partial read cannot prove the whole resource SHA-256. */
  async *resourceRange(ref, { start = 0, endExclusive, signal } = {}) {
    const options = { signal }, { data, pages } = await this.#resourceIndex(ref, options);
    const end = endExclusive ?? data.size;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > data.size)
      throw worldStorageError('WORLD_RANGE_INVALID');
    const digest = start === 0 && end === data.size && !this.#verifiedResources.has(ref.hash) ? this.createDigest() : null;
    let position = 0;
    for (const page of pages) {
      checkCancelled(signal);
      const pageEnd = position + page.length;
      if (position >= end) break;
      if (pageEnd <= start) { position = pageEnd; continue; }
      const node = await this.node(page.ref, options);
      for (const block of node.data.blocks) {
        const blockEnd = position + block.bytes;
        if (position >= end) break;
        if (blockEnd > start && start < end) {
          const data = await this.read(block, options);
          const slice = data.subarray(Math.max(0, start - position), Math.min(block.bytes, end - position));
          digest?.update(slice); yield slice;
        }
        position = blockEnd;
      }
    }
    if(digest){
      if(digest.digestHex()!==data.sha256)throw worldStorageError('WORLD_RESOURCE_INTEGRITY');
      checkCancelled(signal);
      this.#verifiedResources.add(ref.hash);
    }
  }
}

/** File/Blob input, never file.arrayBuffer() on an entire world. */
export async function* blobChunks(blob, { signal } = {}) {
  for (let offset = 0; offset < blob.size; offset += WORLD_BLOCK_BYTES) {
    checkCancelled(signal);
    yield new Uint8Array(await blob.slice(offset, offset + WORLD_BLOCK_BYTES).arrayBuffer());
  }
}
