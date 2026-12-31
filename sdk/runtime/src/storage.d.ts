import type { HeadlessWorld } from './index.js';

export interface WorldBlockRef {hash:string;bytes:number;kind?:string}
export interface WorldBlockBackend {
  /** Host guarantee: write validates the hash and durably stores exact immutable bytes. */
  readonly verifiedWrites?:boolean;
  read(hash:string,expectedBytes:number):Promise<Uint8Array>;
  write(hash:string,bytes:Uint8Array):Promise<void>;
  createDigest?():{update(bytes:Uint8Array):void;digestHex():string};
}
export declare class WorldStorage {
  constructor(backend:WorldBlockBackend);
  hashBytes(bytes:Uint8Array):string;
  put(bytes:Uint8Array,options?:{signal?:AbortSignal;expectedHash?:string}):Promise<WorldBlockRef>;
  read(ref:WorldBlockRef,options?:{signal?:AbortSignal}):Promise<Uint8Array>;
  putResource(source:AsyncIterable<Uint8Array>|Iterable<Uint8Array>,options?:{format?:string;signal?:AbortSignal;preserveChunks?:boolean}):Promise<WorldBlockRef>;
  resource(ref:WorldBlockRef,options?:{signal?:AbortSignal}):AsyncIterable<Uint8Array>;
  resourceRange(ref:WorldBlockRef,options?:{start?:number;endExclusive?:number;signal?:AbortSignal}):AsyncIterable<Uint8Array>;
}
export declare class MemoryWorldBlocks implements WorldBlockBackend {
  constructor(options?:{maxBytes?:number});
  read(hash:string,expectedBytes:number):Promise<Uint8Array>;
  write(hash:string,bytes:Uint8Array):Promise<void>;
}
export declare class WorldDirectory implements WorldBlockBackend {
  constructor(directory:FileSystemDirectoryHandle);
  read(hash:string,expectedBytes:number):Promise<Uint8Array>;
  write(hash:string,bytes:Uint8Array):Promise<void>;
}
export declare function blobChunks(blob:Blob,options?:{signal?:AbortSignal}):AsyncIterable<Uint8Array>;
export interface WorldLock {
  schema:'agentscape.world-lock';version:1;root:WorldBlockRef & {kind:'world'};
  npm:{lockfileVersion:2|3;sha256:string;direct:Array<{name:string;version:string}>};
}
export declare function createWorldLock(root:WorldBlockRef,packageLock:Uint8Array):WorldLock;
export declare function verifyWorldLock(lock:unknown,root:WorldBlockRef,packageLock:Uint8Array):void;
export interface WorldDelivery {lock:unknown;packageLock:Uint8Array}
export interface RestoreOptions {
  active?:'none'|'saved'|'bounded';maxActiveEntities?:number;signal?:AbortSignal;delivery?:WorldDelivery;
}
export interface PreparedWorld {
  summary:{entities:number;assets:number;activeEntities:number;dormantEntities:number;environment:string};
  commit(world:HeadlessWorld):Promise<{root:WorldBlockRef;entities:number}>;
  dispose():void;
}
export declare function exportWorld(world:HeadlessWorld,storage:WorldStorage,writer?:{write(bytes:Uint8Array):unknown|Promise<unknown>},options?:{name?:string;linked?:boolean;baseRoot?:WorldBlockRef;signal?:AbortSignal}):Promise<WorldBlockRef>;
export declare function prepareWorld(storage:WorldStorage,root:WorldBlockRef,options?:RestoreOptions):Promise<PreparedWorld>;
export declare function importWorld(world:HeadlessWorld,storage:WorldStorage,source:AsyncIterable<Uint8Array>,options?:RestoreOptions):Promise<{root:WorldBlockRef;entities:number}>;
