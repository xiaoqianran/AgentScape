/**
 * Framework-independent Three.js semantics. The scene and Object3D remain
 * owned and rendered by the host application.
 */
export interface SemanticObject3D {
  readonly isObject3D: boolean;
  readonly uuid?: string;
  readonly name?: string;
  readonly parent?: SemanticObject3D | null;
}
export interface SemanticScene extends SemanticObject3D {
  readonly isScene: boolean;
}
export type SemanticTarget = string | SemanticObject3D;
export interface SemanticActionContext<T extends SemanticObject3D = SemanticObject3D> {
  readonly object: T;
  readonly world: SemanticWorld;
  /** Cancellation or invalidation signal; callbacks cooperate and own side effects. */
  readonly signal?: AbortSignal;
}
export type SemanticActionFn<T extends SemanticObject3D = SemanticObject3D> = (args: unknown, context: SemanticActionContext<T>) => unknown | Promise<unknown>;
export type SemanticAction<T extends SemanticObject3D = SemanticObject3D> = SemanticActionFn<T> | {
  execute: SemanticActionFn<T>;
  description?: string;
  available?: (context: SemanticActionContext<T>) => boolean;
};
export interface SemanticDefinition<T extends SemanticObject3D = SemanticObject3D> {
  id?: string;
  type?: string;
  label?: string;
  description?: string;
  properties?: unknown;
  read?: () => unknown;
  /** Exact registration teardown, before any reentrant public unregistered observer. */
  onUnregister?: () => void;
  actions?: Record<string, SemanticAction<T>>;
}
export interface SemanticEntity {
  id: string;
  name: string;
  type: string;
  label: string;
  description: string;
  properties: unknown;
  attached: boolean;
  state: unknown;
  actions: Array<{ name: string; description: string; available: boolean }>;
  /** Present only for reader or availability failures; failed state is null. */
  diagnostics?: Array<{ code: 'SEMANTIC_READ_FAILED' | 'SEMANTIC_AVAILABILITY_FAILED' | 'SEMANTIC_PARENT_CYCLE'; message: string; action?: string }>;
}
export interface SemanticEvent {
  type: 'entity.registered' | 'entity.unregistered' | 'action.registered' | 'action.unregistered' | 'action.invoked' | 'disposed';
  id: string | null;
  world: SemanticWorld;
  /** Cleanup failures on disposed; remaining cleanup is still attempted. */
  errors?: readonly unknown[];
}
export interface SemanticPluginManifest {
  readonly id: string;
  readonly version: string;
  readonly apiVersion: 1;
  readonly requires?: { readonly core?: string; readonly capabilities?: readonly string[] };
  readonly provides?: readonly string[];
}
export interface SemanticPluginScope {
  /** Aborted before rollback or uninstall cleanup. Check after awaited work. */
  readonly signal: AbortSignal;
  /** Register synchronous cleanup while installing; released in reverse order. */
  defer(cleanup: () => void): void;
}
/** Existing two-argument installers need no changes. */
export interface SemanticPlugin {
  readonly manifest?: SemanticPluginManifest;
  install(world: SemanticWorld, options?: unknown): void | (() => void) | { dispose(): void };
}
/** Use the scoped form when setup acquires more than one resource. */
export interface ScopedSemanticPlugin {
  readonly manifest?: SemanticPluginManifest;
  install(world: SemanticWorld, options: unknown, scope: SemanticPluginScope): ReturnType<SemanticPlugin['install']>;
}
/** Callable teardown; a stale lease cannot unregister a replacement. */
export interface SemanticRegistration {
  (): boolean;
  isCurrent(): boolean;
}
export interface SemanticWorld {
  readonly scene: SemanticScene;
  register<T extends SemanticObject3D>(object: T, definition?: SemanticDefinition<NoInfer<T>>): SemanticRegistration;
  unregister(target: SemanticTarget): boolean;
  registerAction<T extends SemanticObject3D>(target: T, name: string, action: SemanticAction<NoInfer<T>>): () => boolean;
  registerAction(target: SemanticTarget, name: string, action: SemanticAction): () => boolean;
  getObject<T extends SemanticObject3D>(target: T): T | null;
  getObject(target: SemanticTarget): SemanticObject3D | null;
  inspect(target: SemanticTarget): SemanticEntity | null;
  list(options?: { attachedOnly?: boolean }): SemanticEntity[];
  invoke(target: SemanticTarget, name: string, args?: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
  subscribe(listener: (event: SemanticEvent) => void): () => boolean;
  hasCapability(name: string): boolean;
  listCapabilities(): Array<{name: string; pluginId: string}>;
  use(plugin: ScopedSemanticPlugin | ScopedSemanticPlugin['install'], options?: unknown): () => boolean;
  /** Return cleanup failures on the first disposal; undefined on repeat or reentry. */
  dispose(options: {report: true}): {errors: readonly unknown[]} | undefined;
  dispose(): void;
}
/** Attach without renderer takeover, Studio, task compiler, MCP, permissions or sandbox. */
export declare function attach(scene: SemanticScene): SemanticWorld;
