/** Node-only client for an authenticated AgentScape MCP endpoint. */
export interface ConnectionOptions {
  url?: string;
  token: string;
  /** Per-request timeout in milliseconds; also bounds the initial connection. */
  timeout?: number;
  signal?: AbortSignal;
}
export interface OperationOptions {
  world?: string;
  requestId?: string;
  expectedRevision?: number;
  signal?: AbortSignal;
}
export interface OperationSpec {
  name: string;
  mode: string;
  inputSchema: Record<string, unknown>;
  worldSessionId: 'none' | 'optional' | 'required';
  requestId: 'unsupported' | 'required';
  supportsOptionalRequestId?: true;
  supportsExpectedRevision: boolean;
  requiresExpectedRevision?: true;
}
export interface ToolSpec {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}
export interface OperationResult<T> {
  version: 1;
  ok: true;
  data: T;
  operation?: string;
  requestId?: string;
  worldSessionId?: string;
  revision?: number;
  mutation?: string;
  verification?: unknown;
  attachments?: Array<Record<string, unknown>>;
}
export interface TransformChange {
  position?: [number, number, number];
  quaternion?: [number, number, number, number];
  scale?: number;
}
export class AgentScapeClientError extends Error {
  constructor(code: string, message?: string, options?: { details?: unknown; usage?: boolean });
  readonly code: string;
  readonly details?: unknown;
  readonly usage: boolean;
}
export function usageError(message: string, code?: string): AgentScapeClientError;
export interface SnapshotOptions {
  pageSize?: number;
  /** Whole-snapshot attempts after revision changes, 1–3. */
  attempts?: number;
  maxObjects?: number;
  signal?: AbortSignal;
}
export interface WorldSnapshot {
  worldSessionId: string;
  revision: number;
  total: number;
  objects: Array<{ id: string } & Record<string, unknown>>;
}
export interface PoseEdit { id: string; transform: { position: [number,number,number]; quaternion?: [number,number,number,number] }; }
export interface RevisionCursor { worldSessionId: string; revision: number; }
export interface RevisionPage {
  status: 'ok' | 'snapshot-required';
  cursor: RevisionCursor;
  revisions: number[];
  hasMore: boolean;
}
type Vec3 = [number, number, number];
export interface NavigationRequest { actor: string; position: Vec3; }
export interface NavigationPreview extends NavigationRequest {
  revision: number;
  reachable: boolean;
  reason?: string | null;
  path: Vec3[];
  cost: number | null;
  buildVersion?: number;
}
export interface NavigationDiagnosis extends NavigationRequest {
  revision: number;
  status: string;
  current: Pick<NavigationPreview, 'reachable' | 'reason' | 'path'>;
  candidates: Array<Record<string, unknown>>;
  recommendation: { interaction: Record<string, unknown>; provisional: true; then: NavigationRequest; instruction: string } | null;
  actionRoute?: Record<string, unknown>;
}
export interface PhysicsInspection {
  id: string;
  revision: number;
  tick: number;
  position: Vec3;
  quaternion: [number, number, number, number];
  colliderCount: number;
}
export type PhysicsObservation = PhysicsInspection & (
  | { source: 'solver'; bodyType: 'dynamic' | 'fixed' | 'kinematic'; motion: {
      sleeping: boolean; linearVelocity: Vec3; angularVelocity: Vec3; linearSpeed: number; angularSpeed: number;
    } }
  | { source: 'transform-state'; bodyType: null; motion: null }
);
export interface SemanticCapability {
  id:string; target:string; name:string; action:'invoke'; source:'asset'|'environment'|'project'|'native-physics';
  executor:'query'|'editor'|'interaction'|'world-action'|'project-action';
  description:string; parameters:Record<string,unknown>; available:boolean|null;
  partName?:string; reason?:string; canApproach?:boolean; verification:string;
  capabilitySource?:'declared'|'physical-inference'; graspVerified?:false;
}
export interface WorldSessionInfo {
  worldSessionId: string; environmentId: string; tick: number; execution: 'running' | 'idle'; expiresAt: number | null;
  actionBudget: Record<string, unknown>;
}
/** Known v1 payloads. An unrecognized operation still returns unknown. */
export interface WorldOperationData {
  'world.create': WorldSessionInfo;
  'world.status': WorldSessionInfo;
  'world.list': { sessions: WorldSessionInfo[] };
  'world.close': { worldSessionId: string; state: 'closed' };
  'world.restore': WorldSessionInfo;
  'world.save': { saveId: string };
  'world.revisions': RevisionPage;
  'query.objects': { revision: number; total: number; offset: number; nextOffset: number | null;
    objects: WorldSnapshot['objects'] };
  'object.inspect': { id: string; capabilities: SemanticCapability[]; [field: string]: unknown };
  'scene.interact': { id: string; status: 'running' };
  'physics.inspect': PhysicsObservation;
  'navigation.preview': NavigationPreview;
  'navigation.diagnose': NavigationDiagnosis;
  'navigation.move': { id: string; status: 'running' };
}
export interface AgentScapeClient {
  readonly server?: { name: string; version: string };
  readonly tools: readonly ToolSpec[];
  operations(options?: { signal?: AbortSignal }): Promise<readonly OperationSpec[]>;
  call<T = unknown>(name: string, input?: Record<string, unknown>, options?: Pick<OperationOptions, 'world' | 'signal'>): Promise<OperationResult<T>>;
  execute<K extends keyof WorldOperationData>(operation: K, params?: Record<string, unknown>, options?: OperationOptions): Promise<OperationResult<WorldOperationData[K]>>;
  execute<T = unknown>(operation: string, params?: Record<string, unknown>, options?: OperationOptions): Promise<OperationResult<T>>;
  update<T = unknown>(world: string, id: string, changes: TransformChange, options?: Omit<OperationOptions, 'world'> & {allowLegacyFullTransform?:boolean}): Promise<OperationResult<T>>;
  prepareUpdate(world:string,id:string,changes:TransformChange,options?:Omit<OperationOptions,'world'> & {allowLegacyFullTransform?:boolean}):Promise<{
    options:{world:string;expectedRevision:number;requestId:string}
  } & ({operation:'object.patchTransform';params:{id:string;changes:TransformChange}} |
       {operation:'object.setTransform';params:{id:string;transform:TransformChange}})>;
  waitTask(world:string,jobId:string,options?:{timeoutMs?:number;pollMs?:number;signal?:AbortSignal}):Promise<OperationResult<{id:string;status:'succeeded'|'failed'|'cancelled'|'quarantined';result:unknown}>>;
  /** Read a revision-checked object projection from an authorized headless session. */
  snapshot(world: string, options?: SnapshotOptions): Promise<WorldSnapshot>;
  /** Read bounded managed-edit invalidations; snapshot-required means refresh the object projection. */
  revisions(world: string, options?: { after?: RevisionCursor; limit?: number; signal?: AbortSignal }): Promise<OperationResult<RevisionPage>>;
  /** One authenticated push stream. Reconnect explicitly from the last processed cursor. */
  watchRevisions(world: string, options?: { after?: RevisionCursor; limit?: number; signal?: AbortSignal }): AsyncGenerator<RevisionPage>;
  /** Atomically edit 2–16 managed object poses in a headless world; no scale, assets or native objects. */
  transformTransaction<T = unknown>(world: string, transforms: PoseEdit[], options: { expectedRevision: number; requestId?: string; signal?: AbortSignal }): Promise<OperationResult<T>>;
  /** Read one runtime root pose. Transform-only entries have no solver motion. */
  inspectPhysics(world: string, id: string, options?: { signal?: AbortSignal }): Promise<OperationResult<PhysicsObservation>>;
  /** Preview the real navmesh without moving the actor or asserting arrival. */
  previewNavigation(world: string, input: NavigationRequest, options?: { signal?: AbortSignal }): Promise<OperationResult<NavigationPreview>>;
  diagnoseNavigation(world: string, input: NavigationRequest, options?: { signal?: AbortSignal }): Promise<OperationResult<NavigationDiagnosis>>;
  /** Starts the same cancellable Scene navigation job. Check task.status for actual outcome. */
  navigate(world: string, input: NavigationRequest, options: { expectedRevision: number; requestId?: string; signal?: AbortSignal }): Promise<OperationResult<{ id: string; status: 'running' }>>;
  close(): Promise<void>;
}
export function connect(options: ConnectionOptions): Promise<AgentScapeClient>;
