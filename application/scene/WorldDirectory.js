import { checkHash, hashBlockBytes, WORLD_BLOCK_BYTES, worldStorageError } from './WorldStorage.js';

/** Browser File System Access / OPFS backend. Directory handles cannot represent symbolic links. */
export class WorldDirectory {
  get verifiedWrites(){return true;}
  constructor(directory) { this.directory = directory; }
  async read(hash, expectedBytes) {
    checkHash(hash);
    const file = await (await this.directory.getFileHandle(hash)).getFile();
    if (file.size !== expectedBytes || file.size > WORLD_BLOCK_BYTES) throw worldStorageError('WORLD_SIZE_MISMATCH');
    return new Uint8Array(await file.arrayBuffer());
  }
  async write(hash, bytes) {
    checkHash(hash);
    if (!(bytes instanceof Uint8Array) || bytes.length > WORLD_BLOCK_BYTES)
      throw worldStorageError('WORLD_INTEGRITY_MISMATCH');
    const copy=new Uint8Array(bytes);
    if(await hashBlockBytes(copy)!==hash)throw worldStorageError('WORLD_INTEGRITY_MISMATCH');
    // Reuse only verified immutable content, rather than rewriting shared world
    // blocks every time. A corrupt existing block is not safe to reuse.
    try {
      const existing = await this.read(hash, bytes.length);
      if (await hashBlockBytes(existing) !== hash) throw worldStorageError('WORLD_INTEGRITY_MISMATCH');
      return;
    } catch (error) { if (error.name !== 'NotFoundError') throw error; }
    // Writes finish before roots may be published.
    const file = await this.directory.getFileHandle(hash, { create: true });
    const writer = await file.createWritable();
    try { await writer.write(copy); await writer.close(); }
    catch (error) { await writer.abort().catch(() => {}); throw error; }
  }
}
