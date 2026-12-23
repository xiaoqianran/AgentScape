import type { NativeSceneOptions, ObjectScene, SemanticPlugin } from './index.js';
export interface PhysicsPlugin extends SemanticPlugin {
  readonly ready: Promise<ObjectScene>;
}
/** Loads the native engine on installation, not on import. Single-use plugin. */
export declare function physics(options: Omit<NativeSceneOptions, 'scene'>): PhysicsPlugin;
