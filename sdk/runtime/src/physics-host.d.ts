import type { RuntimePhysicsAdapter } from './index.js';

/** Adapter ABI for trusted providers implementing the complete native backend contract. */
export declare function physicsForBackend(backend: object & {
  identity:string;
  capabilities:readonly string[];
  executionModes:readonly string[];
  supportsExecutionMode(mode:string):boolean;
  hasCapability(name:string):boolean;
  init():Promise<unknown>;
  createWorld():unknown;
  step(world:unknown,dt:number):unknown;
  dispose(world:unknown):void;
}):RuntimePhysicsAdapter;
