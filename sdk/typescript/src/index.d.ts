export { attach } from './core.js';
export type {
  SemanticWorld, SemanticScene, SemanticObject3D, SemanticTarget,
  SemanticAction, SemanticActionFn, SemanticActionContext, SemanticDefinition, SemanticRegistration,
  SemanticEntity, SemanticEvent, SemanticPlugin, SemanticPluginScope, SemanticPluginManifest, ScopedSemanticPlugin
} from './core.js';
export declare const AgentScape: {
  readonly attach: typeof import('./core.js').attach;
  readonly extend: typeof import('./core.js').attach;
};
