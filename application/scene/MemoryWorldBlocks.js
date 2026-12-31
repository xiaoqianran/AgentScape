import { WORLD_BLOCK_BYTES, checkHash, hashBlockBytes, worldStorageError } from './WorldStorage.js';

/** Bounded volatile WorldBlockBackend for embedded worlds; use OPFS or disk for durable saves. */
export class MemoryWorldBlocks {
  get verifiedWrites(){return true;}
  #blocks = new Map();
  #used = 0;
  #limit;
  constructor({ maxBytes = 64 * 1024 * 1024 } = {}) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw worldStorageError('WORLD_STORAGE_BUDGET');
    this.#limit = maxBytes;
  }
  async write(hash, bytes) {
    checkHash(hash);
    if (!(bytes instanceof Uint8Array) || bytes.length > WORLD_BLOCK_BYTES) throw worldStorageError('WORLD_BLOCK_BUDGET');
    const copy=new Uint8Array(bytes);
    if (await hashBlockBytes(copy) !== hash) throw worldStorageError('WORLD_INTEGRITY_MISMATCH');
    if (this.#blocks.has(hash)) return;
    if (bytes.length > this.#limit - this.#used) throw worldStorageError('WORLD_STORAGE_BUDGET');
    this.#blocks.set(hash,copy);
    this.#used += bytes.length;
  }
  async read(hash, expectedBytes) {
    const bytes = this.#blocks.get(checkHash(hash));
    if (!bytes) throw worldStorageError('WORLD_BLOCK_MISSING');
    if (bytes.length !== expectedBytes) throw worldStorageError('WORLD_SIZE_MISMATCH');
    return bytes.slice();
  }
}
