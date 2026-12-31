import type { NavigationPreview, PhysicsObservation, SemanticCapability } from '../client.mjs';
export type { NavigationPreview, PhysicsObservation, SemanticCapability } from '../client.mjs';

export declare function attach(scene: Parameters<typeof import('./core.js').attach>[0]): ReturnType<typeof import('./core.js').attach>;
export declare function attach(scene: NativeSceneOptions['scene'], options: Omit<NativeSceneOptions, 'scene'>): Promise<ObjectScene>;
type BodyKind = 'dynamic' | 'fixed' | 'kinematic';
type ObjectPhysics = Omit<NonNullable<NativeSceneComponentInput['physics']>, 'colliders' | 'body'> &
  ({body:BodyKind; type?:never} | {type:BodyKind; body?:never}) & {
  colliders?: NonNullable<NativeSceneComponentInput['physics']>['colliders'];
};
type ObjectOptions = Omit<NativeSceneComponentInput, 'object' | 'id' | 'physics' | 'parent'> & {
  id?: string; label?: string; tags?: string[]; physics?: ObjectPhysics;
};
type NativeTarget = string | {readonly isObject3D:boolean};
type NativePoint = Vec3 | {readonly isVector3:boolean; toArray():number[]} | Exclude<NativeTarget,string>;
type ObjectJob = ReturnType<SceneHandle['waitJob']>;
export interface ObjectActor {
  id:string;
  navigateTo(position:NativePoint|string, options?:{distance?:number}):ObjectJob;
  pickup(target:NativeTarget):ObjectJob;
  place(target:NativeTarget,surfaceId?:string):ObjectJob;
  drop(target:NativeTarget):ObjectJob;
  cancel():boolean;
  observe(options?:Omit<AgentPerceptionInput,'actorIds'|'view'>):AgentPerceptionBatch;
  tools():string[];
  execute(name:string,args?:unknown):unknown;
  actions:{define(name:string, fn:(args:any)=>unknown):()=>boolean};
}
export interface NativeQueryFilter { tag?:string; scope?:'native'|'managed'|'all' }
export interface NativeDiagnostic { code:string; id:string; reason?:string; action?:'rebind-required'; error?:unknown }
export interface ObjectScene extends NativeSceneHandle {
  native: NativeSceneNative;
  register(object: NativeSceneComponentInput['object'], options?: ObjectOptions): NativeSceneComponent;
  physics: {
    add(object:NativeSceneComponentInput['object'],options:ObjectPhysics & Pick<ObjectOptions,'id'|'label'|'surfaces'|'tags'>):NativeSceneComponent;
    remove(target:NativeTarget):boolean;
    /** Re-admit changed mesh-bounds geometry while idle; replaces the binding and resets motion. */
    rebuild(target:NativeTarget):NativeSceneComponent;
    getBody(target:NativeTarget):unknown;
    teleport(target:NativeTarget,position:NativePoint):void;
    setVelocity(target:NativeTarget,velocity:NativePoint):void;
    applyImpulse(target:NativeTarget,impulse:NativePoint):void;
    onCollision(target:NativeTarget,fn:(other:any|null,info:unknown)=>void):()=>boolean;
  };
  actor(id:string):ObjectActor;
  agents:{add<T extends {readonly isObject3D:boolean}>(object:T,options?:{id?:string;animations?:readonly unknown[];position?:NativePoint}):
    Promise<ObjectActor & {object:T;play(name:string):unknown;remove():Promise<SceneResult>}>};
  assetIO:{
    load<T>(loader:{loadAsync(url:string):Promise<T>},url:string):Promise<T>;
    generate(provider:(prompt:string,options:{signal?:AbortSignal})=>unknown,prompt:string,options?:{loader?:{loadAsync(url:string):Promise<unknown>};signal?:AbortSignal}):Promise<unknown>;
  };
  /** Remove a borrowed binding; false if it is absent. Does not delete host geometry or managed actors. */
  unregister(target:NativeTarget):boolean;
  get(id:string):any|null;
  /** Resolve the current public object by ID or exact Object3D reference, as in Core. */
  getObject<T extends Exclude<NativeTarget,string>>(target:T):T|null;
  getObject(target:NativeTarget):NativeSceneComponent['object']|null;
  find(filter?:NativeQueryFilter):any[];
  within(origin:NativePoint,radius:number,filter?:NativeQueryFilter):any[];
  nearest(origin:NativePoint,filter?:NativeQueryFilter):any|null;
  distance(a:NativePoint,b:NativePoint):number;
  raycast(from:NativePoint,to:NativePoint):unknown;
  advance(seconds:number):void;
  update(timestamp: number): void;
  dispose(): void;
}
export type { SemanticWorld, SemanticScene, SemanticObject3D, SemanticTarget, SemanticAction, SemanticDefinition, SemanticRegistration, SemanticEntity, SemanticEvent, SemanticPlugin, SemanticPluginScope, ScopedSemanticPlugin } from './core.js';
export type Vec3 = [number, number, number];
export type NavigationRecoveryProgress={kind:'partial-route-progress';endpointBefore:Vec3;endpointAfter:Vec3;remainingBefore:number;remainingAfter:number;gain:number;minimumGain:number};
export type Quaternion = [number, number, number, number];
export type CapabilityLevel = 'visual' | 'physical' | 'interactive';
export interface CodeExecutionOptions { mode: 'disabled' | 'worker-wasm' | 'trusted-local' | 'os-isolated'; authorized?: boolean; remote?: boolean; wallTimeoutMs?: number; timeoutMs?: number; memoryBytes?: number; configPath?: string }
export interface ThreeCodeInput { kind:'three-code'; source:string; definition?:Record<string,unknown> }
export interface Transform { position?: Vec3; quaternion?: Quaternion; scale?: number }
export interface AssetRecipe { schema: 'agentscape.asset-recipe'; schemaVersion: 1; id: string; parts: unknown[]; capabilities?: { level: CapabilityLevel; physics?: unknown; actions?: string[]; surfaces?: unknown[] } }
export interface MechanicalComponent {
  id:string;parent:string|null;shape:'group'|'box'|'sphere'|'cylinder';position:Vec3;size:Vec3;color:string;collision:boolean;
}
export interface MechanicalMotion {
  id:string;node:string;type:'revolute'|'prismatic';axis:Vec3;limits:[number,number];open:number;
  mass:number;friction:number;stiffness:number;damping:number;
}
export interface MechanicalDraft {
  schema:'agentscape.mechanical-draft';schemaVersion:1;name:string;type:string;
  components:MechanicalComponent[];motions:MechanicalMotion[];
  body?:'fixed'|'dynamic';
  /** Validated against the top face of an actual fixed root box, not visual geometry. */
  surfaces?:Array<{id:string;localPosition:Vec3;size:[number,number]}>;
}
export interface ReviewPhysics { body: 'fixed' | 'dynamic'; mass: number; friction: number; colliders?: Array<{shape:'box';halfExtents:Vec3;translation?:Vec3}> }
export interface InteractionReview { proposalId:string; confirmed:true; physics:ReviewPhysics; parts?: Array<{id:string;node:string;parent?:string;motionHypothesisId?:string;physics:ReviewPhysics;
  joint:{type:'prismatic'|'revolute';axis:Vec3;parentAnchor:Vec3;childAnchor:Vec3;limits:[number,number];motor?:{stiffness:number;damping:number}}}> }
export interface GLBInput { kind:'glb';bytes:Uint8Array;name?:string;urdfBytes?:Uint8Array;review?:InteractionReview }
export interface KinematicHypothesis { id:string;source:'gltf-animation'|'static-geometry';node:string|null;nodeIndex:number;jointType:'revolute'|'prismatic';axisWorld:Vec3;pivotWorld:Vec3;limits:[number,number]|null;reviewFrame?:{parent:'$root';parentAnchor:Vec3;childAnchor:Vec3};evidence:Record<string,unknown>;missing:string[];status:'candidate';executable:false;physicsVerified:false;functionVerified:false }
export interface KinematicEvidence { schema:'agentscape.kinematic-evidence';schemaVersion:1;hypotheses:KinematicHypothesis[];issues:Array<{code:string;[key:string]:unknown}>;limitations:string[];truncated?:boolean;evidenceSources:string[] }
export interface KinematicScreenResult { id:string;source:string;jointType:string;status:'simulation-passed'|'simulation-failed'|'blocked';mechanicalFeasible:boolean;physicsVerified:false;functionVerified:false;admission:'not-granted';assumptions?:Record<string,unknown>|null;trials?:Array<{target:number|null;status:'simulation-passed'|'simulation-failed'|'blocked';mechanicalFeasible:boolean;assumptions?:Record<string,unknown>;evidence?:Record<string,unknown>;diagnostics?:Array<{code:string}>}>;evidence?:Record<string,unknown>;diagnostics?:Array<{code:string}> }
export interface KinematicScreen { schema:'agentscape.kinematic-screen';schemaVersion:1;proposalId:string;sourceHash:string;results:KinematicScreenResult[];admission:'not-granted';interpretation:string }
export interface CapabilityProposal { schema:'agentscape.capability-proposal';schemaVersion:1;proposalId:string;sourceHash:string;urdfHash:string|null;compilerVersion:string;
  bindingTargets?:{meshNodes:number;nodes:string[];reason:'NO_SEPARATE_GEOMETRY'|'NO_UNIQUE_PART_NAMES'|null};
  physics:{body:null;mass:null;friction:null;colliders:unknown[]};kinematics:KinematicEvidence;
  parts:Array<{id:string;node:string;parent?:string;joint:Record<string,unknown>;physics?:Record<string,unknown>;confidence?:number;executable:false;physicsVerified:false;missing:string[]}>;
  operations:Array<{action:string;part?:string;executable:false;physicsVerified:false;requires:string}>;missing:string[];evidence:Record<string,unknown> }
export interface ObjectPurpose { need:string; recipe:string; version:string; slot?:string; group?:string }
export interface InteractionPoint { id:string; position:Vec3; forward:Vec3 }
export interface ModelInput { id: string; purposes?:ObjectPurpose[]; interactionPoints?:InteractionPoint[]; asset: string | AssetRecipe | MechanicalDraft | GLBInput | ThreeCodeInput; level?: CapabilityLevel; transform?: Transform; position?: Vec3 }
export interface Diagnostic { code: string; message: string; stage: string; retryable: boolean }
export type AdmissionStatus = 'ready' | 'provisional' | 'rejected';
export interface AdmissionLayer { status: AdmissionStatus; reasons: string[]; required: boolean }
export interface AssetAdmission { status: AdmissionStatus; reasons: string[]; layers: { provider: AdmissionLayer; compiler: AdmissionLayer; runtime: AdmissionLayer } }
export interface SceneResult<T = unknown> { schema: 'agentscape.scene-result'; schemaVersion: 1; operation: string; status: 'succeeded' | 'failed' | 'cancelled'; mutation?:'none'|'committed'|'rolled-back'|'partial'|'unknown'; appliedCount?:number; revision: number; id?: string; admission: AssetAdmission | null; verification: { status: 'not-requested' | 'verified' | 'unverified'; evidence: unknown }; diagnostics: Diagnostic[]; value: T }
export interface JobRef { id: string; status: 'running' | 'succeeded' | 'failed' | 'cancelled' }
export interface AffordancePhysics { registered: boolean; body: 'fixed' | 'dynamic' | 'kinematic' | null; currentBody: 'fixed' | 'dynamic' | 'kinematic' | null; mass: number | null; friction: number | null; colliderCount: number }
export interface AffordanceJoint { type: 'fixed' | 'revolute' | 'prismatic'; axis?: Vec3; limits?: [number, number]; parentAnchor?: Vec3; childAnchor?: Vec3; [key: string]: unknown }
export interface ArticulationState { id: string; partName: string; jointType: string; coordinate: number; target: number | null; error: number | null; tolerance: number; limits: [number, number] | null; localAxis: Vec3; coordinateReference: 'rest-zero-pose' }
export interface AffordanceAction {
  action: string; parameters: Record<string, unknown>; execution: 'query' | 'editor' | 'interaction' | 'world-action' | 'project-action';
  available: boolean | null; canApproach?:boolean; reason?: string | null; partName?: string; distance?: number; maxDistance?: number;
  targetPosition?: Vec3; blocker?: Record<string, unknown>; joint?: AffordanceJoint; state?: ArticulationState | null;
  contract?: { id: string; capability: string; action: string; target: { entityId: string; partName: string }; preconditions: unknown[]; effects: unknown[]; stateTransition: Record<string, unknown>; verifierTarget: Record<string, unknown> };
}
export interface ObjectAffordances {
  purposes?:ObjectPurpose[];
  interactionPoints?:Array<InteractionPoint & {world:{position:Vec3;forward:Vec3}|null}>;
  schema: 'agentscape.object-affordances'; schemaVersion: 1; id: string; source: 'asset' | 'environment' | 'composite';
  label: string; kind: string; position: Vec3; state: Record<string, unknown>;
  physics?: AffordancePhysics;
  actions: AffordanceAction[]; capabilities?:SemanticCapability[];
  providers?:string[];stateProviders?:Record<string,Record<string,unknown>>;stateConflicts?:string[];
  capabilityCandidates?:Array<{action:string;executable:false;reason:string;source:string}>;
  evidenceKind: string; physicsVerified: false; pending: boolean;
}
export interface AffordanceListing { schema: string; total: number; entities: ObjectAffordances[] }
export interface PresentationCamera {name?:string;position:Vec3;target:Vec3;fov?:number;aspect?:number;near?:number;far?:number}
export interface PresentationShadow {mapSize?:512|1024|2048|4096;bias?:number;normalBias?:number;radius?:number}
export type PresentationLight = {name?:string;color?:string;intensity:number;position:Vec3;castShadow?:boolean} & (
  {type:'directional';target:Vec3;shadow?:PresentationShadow & {extent?:number}} | {type:'point';distance?:number;shadow?:Omit<PresentationShadow,'mapSize'> & {mapSize?:512|1024}} |
  {type:'spot';target:Vec3;distance?:number;angle?:number;penumbra?:number;shadow?:PresentationShadow});
export interface ScenePresentation {cloudPreset?:'cloud-lab-cumulus';camera?:PresentationCamera|null;lights?:PresentationLight[];environment?:{preset:string;intensity?:number;background?:boolean}|null}
export type Edit = { type: 'add'; model: Omit<ModelInput, 'asset'> & { asset: string } } | { type: 'setTransform'; id: string; transform: Transform } | { type: 'remove'; id: string } | { type: 'replaceAsset'; id: string; asset: string; level?: CapabilityLevel } | {type:'setPresentation';presentation:ScenePresentation};
export type PhysicalInteraction = { action: 'push' | 'drag'; actor: string; target: string; args: { direction: Vec3; distance: number; maxForce?: number } }
  | { action: 'rotate'; actor: string; target: string; args: { axis: Vec3; angle: number; maxTorque?: number } }
  | { action: 'slide'; actor: string; target: string; args: { part: string } & ({ target: number; distance?: never } | { distance: number; target?: never }) }
  | { action: 'rotateJoint'; actor: string; target: string; args: { part: string } & ({ target: number; angle?: never } | { angle: number; target?: never }) };
export interface KeyframeEnvironment {weather:'clear'|'rain'|'snow'|'fog'|'storm'|'dust';daylight:number;wind?:Vec3;precipitation?:number;humidity?:number;temperatureC?:number;sunAzimuth?:number;sunElevation?:number; cloudSeed?:number}
export type KeyframeTrack = {id:string;interpolation?:'linear'|'smooth'|'step'} & ({kind:'environment';keyframes:Array<{tick:number;value:KeyframeEnvironment}>}|{kind:'visualTransform';targetId:string;keyframes:Array<{tick:number;value:Required<Transform>}>});
export type NpcMissionGoal={id:string;dependsOn?:string[]}&({kind:'visit';destinations:Vec3[];tolerance?:number;carrying?:string}|{kind:'observe';targetId:string;maxAttempts?:number}|{kind:'actuate';targetId:string;action:string;partName?:string;maxAttempts?:number}|{kind:'pickup';targetId:string;fromSupport?:{targetId:string;surfaceId:string};maxAttempts?:number}|{kind:'place';targetId:string;objectId:string;surfaceId?:string;maxAttempts?:number});
export interface NpcCarryEvidence {objectId:string;position:Vec3;anchorError:number;attachment:'kinematic-anchor';graspVerified:false}
export type NpcMissionEvidence={kind:'visit';destinationIndex:number;position:Vec3;carry?:NpcCarryEvidence}|{kind:'observe';targetId:string;position:Vec3}|{kind:'actuate';targetId:string;partName:string;action:string;jointType:'prismatic'|'revolute';coordinate:number;target:number;settled:true}|{kind:'pickup';targetId:string;carry:NpcCarryEvidence;sourceSupport?:{targetId:string;surfaceId:string;contactVerified:true;position:Vec3}}|{kind:'place';targetId:string;objectId:string;surfaceId:string;position:Vec3;settled:true;contactVerified:true};
export interface NpcResourceWait {reason:'actor-reserved'|'actor-navigating'|'target-reserved'|'payload-held'|'object-settling'|'joint-busy'|'worker-busy'|'worker-cargo';resourceId:string;ownerId?:string;ticks:number;cycle?:string[]}
export interface NpcMissionProgress {id:string;failedAttempts:number;triedDestinations:number[];evidence:NpcMissionEvidence|null;lastFailure:'unreachable'|'blocked'|'error'|'not-visible'|'position-unverified'|'timeout'|'target-removed'|'action-unverified'|'action-unsupported'|'carry-unverified'|'resource-timeout'|'resource-deadlock'|null;resourceWait?:NpcResourceWait}
export interface NpcMissionStatus {status:'running'|'completed'|'failed';goals:Array<NpcMissionProgress&{status:'completed'|'failed'|'blocked'|'ready'|'waiting'}>}
export interface NpcTeamTask {id:string;candidates:string[];dependsOn?:string[];handoffFrom?:string;mission:{kind:'mission';goals:NpcMissionGoal[]}}
export type NpcTeamFailure='mission-failed'|'member-unavailable'|'target-removed'|'no-candidates'|'resource-timeout';
export interface NpcTeamTaskProgress {id:string;attempts:Array<{actorId:string;reason:NpcTeamFailure}>;assignment:{actorId:string;progress:NpcMissionProgress[]}|null;lastFailedAssignment?:{actorId:string;progress:NpcMissionProgress[]};failure:NpcTeamFailure|null;resourceWait?:NpcResourceWait}
export interface NpcTeamProgress {retiredActors:string[];tasks:NpcTeamTaskProgress[]}
export interface NpcTeamStatus {status:'running'|'completed'|'failed';tasks:Array<NpcTeamTaskProgress&{status:'ready'|'waiting'|'running'|'completed'|'failed'|'blocked';mission?:NpcMissionStatus}>}
export type NpcGoal={kind:'patrol';waypoints:Vec3[];dwellTicks?:number}|{kind:'watch';targetId:string}|{kind:'follow';targetId:string;distance?:number}|{kind:'survey';targetIds:string[]}|{kind:'mission';goals:NpcMissionGoal[]}|{kind:'team';tasks:NpcTeamTask[]};
export type NpcTier='foreground'|'normal'|'background';
export type NpcScheduling={kind:'priority';tier:NpcTier}|{kind:'distance';focusId:string;nearDistance:number;farDistance:number};
export interface NpcConfig {goal:NpcGoal;scheduling?:NpcScheduling;autoRepair?:'local';enabled?:boolean;intervalTicks?:number;memoryTicks?:number;speed?:number;radius?:number;horizontalFov?:number;verticalFov?:number}
export interface NpcRepairProposal {workerId:string;taskId?:string;goalId:string;repairCount:number;candidateId:string;position:Vec3;reason:string}
export interface NpcRepairContext {actorId:string;workerId:string;taskId?:string;goalId:string;repairCount:number;mission:{kind:'mission';goals:NpcMissionGoal[]};progress:NpcMissionProgress[];workerPosition:Vec3;focusPosition:Vec3;candidates:Array<{id:string;position:Vec3;cost:number}>}
export interface NpcRepairHistory {workerId:string;taskId?:string;goalId:string;previous:NpcMissionProgress;waypointId:string;position:Vec3;reason:string;strategy?:'local';priorTeamAttempt?:{actorId:string;reason:'mission-failed'}}
export interface NpcRepairPreview {actorId:string;valid:true;scope:'repair-admission-only';goal:Extract<NpcGoal,{kind:'mission'|'team'}>;history:NpcRepairHistory}
export type NpcCommand={operation:'status'}|{operation:'set-auto-repair';actorId:string;enabled:boolean}|{operation:'set';actorId:string;config:NpcConfig}|{operation:'apply-plan';actorId:string;config:NpcConfig;allowReplace?:boolean}|{operation:'apply-repair';actorId:string;proposal:NpcRepairProposal}|{operation:'remove';actorId:string}|{operation:'step';steps:number};
export interface NpcPlanCatalog {actorId:string;truncated:boolean;entities:Array<{id:string;assetId:string;position:Vec3|null;navigate:boolean;holdAnchor:boolean;configured:boolean;busy:boolean;heldObject:string|null;carryable:boolean;surfaces:string[];actions:Array<{action:string;partName:string}>}>}
export interface NpcPlanPreview {actorId:string;config:NpcConfig;valid:true;scope:'admission-only';replacesPolicy:boolean;catalogTruncated:boolean}
export interface NpcReplayActor {actorId:string;active:boolean;state:{config:NpcConfig;missionProgress?:NpcMissionProgress[];teamProgress?:NpcTeamProgress;repairHistory?:NpcRepairHistory[];autoRecovery?:{status:'waiting-navigation'|'review-required';repairCount:number;waitTicks:number;reason:string};outcome:string}}
export interface NpcReplayArchive {schema:'agentscape.npc-replay';schemaVersion:1;status:'recording'|'stopped'|'world-boundary'|'capacity'|'capture-error';checkpoint:{seq:number;tick:number;hash:string|null;actors:NpcReplayActor[];digest:string};events:Array<{seq:number;tick:number;previousHash:string|null;hash:string;changes:Array<{actorId:string;before:string;after:NpcReplayActor|null}>}>;dropped:number;lastSeq:number;lastHash:string|null}
export interface NpcStatus {tickRate:number;maxDecisionsPerTick:number;maxInFlight:number;advanced?:number;actors:Array<{actorId:string;active:boolean;config:NpcConfig;cursor:number;delay:number;memory:{position:Vec3;ageTicks:number}|null;memories?:Array<{targetId:string;position:Vec3;ageTicks:number}>;missionProgress?:NpcMissionProgress[];mission?:NpcMissionStatus;teamProgress?:NpcTeamProgress;team?:NpcTeamStatus;repairHistory?:NpcRepairHistory[];autoRecovery?:{status:'waiting-navigation'|'review-required';repairCount:number;waitTicks:number;reason:string};teamAssignment?:{leaderId:string;taskId:string};outcome:'idle'|'arrived'|'unreachable'|'blocked'|'cancelled'|'error'|'observed'|'not-visible'|'holding';effectiveTier:NpcTier;inFlight:boolean}>}
export type KeyframeCommand={operation:'status'|'play'|'pause'}|{operation:'replace';tracks:KeyframeTrack[]}|{operation:'seek';tick:number}|{operation:'step';steps:number};
export interface KeyframeStatus {tracks:KeyframeTrack[];playhead:number;playing:boolean;duration:number;tickRate:number;environment:KeyframeEnvironment;environmentRendered:boolean;lastError:string|null;advanced?:number}
export interface PrefabMember {id:string;asset:string;level:CapabilityLevel;transform:Transform}
export type PrefabDocument =
  | {schema:'agentscape.prefab';schemaVersion:1;name:string;members:PrefabMember[]}
  | {schema:'agentscape.prefab';schemaVersion:2;name:string;members:Array<PrefabMember & {purposes?:ObjectPurpose[]}>}
  | {schema:'agentscape.prefab';schemaVersion:3;name:string;members:Array<PrefabMember & {purposes?:ObjectPurpose[];interactionPoints?:InteractionPoint[]}>};
export type PrefabPreflight = Omit<PrefabInstantiate,'operation'|'requestId'> & {operation:'preflight'};
export interface PrefabPreflightReport {
  schema:'agentscape.prefab-preflight';schemaVersion:1;instanceId:string;scope:'admission-only';canInstantiate:boolean;
  authorization:'unchecked';sceneConditions:'unchecked';
  members:Array<{memberId:string;id:string;asset:string;level:CapabilityLevel;assetStatus:'present'|'missing'|'rejected';levelStatus:'supported'|'unsupported'|'unchecked';assetId?:string;admission?:unknown;purposes:Array<ObjectPurpose & {status:'available'|'missing'|'unchecked'}>}>;
  diagnostics:Array<{memberId:string;stage:'override'|'id'|'asset'|'transform';code:string}>;
}
export interface PrefabInstance {schema:'agentscape.prefab-instance';schemaVersion:1;instanceId:string;committed:true;instances:Array<{memberId:string;id:string;asset:string;admission:unknown}>}
export type PrefabCapture = {operation:'capture';name:string;ids:string[];origin?:Vec3};
export type PrefabInstantiate = {operation:'instantiate';prefab:PrefabDocument;instanceId:string;transform?:Transform;overrides?:Array<{memberId:string;id?:string;transform?:Transform}>;requestId?:string;expectedRevision?:number};
export interface PortalLink {id:string;label:string;entry:Vec3;exit:Vec3;entryRadius:number}
export interface AgentPerceptionInput {actorIds:string[];radius?:number;horizontalFov?:number;verticalFov?:number;maxResults?:number;includeOccluded?:boolean;view?:"diagnostic"|"actor"}
export interface AgentPerceptionBatch {schema:'agentscape.perception-batch.v1';observations:Array<{schema:string;status:string;actorId:string;observations?:Array<{id:string;position:Vec3;visibility:'visible'|'occluded';distance:number;[key:string]:unknown}>;sounds?:Array<HeardSound & {emittedTick:number;heardAtTick:number}>;[key:string]:unknown}>}
export type Interaction = {action:'portal';actor:string;portalId:string} | { action: 'invoke'; target: string; name: string; actor?: string; partName?: string; source?:'asset'|'environment'|'project'|'native-physics'; args?: Record<string, unknown> } | { action: 'custom'; target: string; name: string; args?: Record<string, unknown>; actor?: string } | PhysicalInteraction | { action: 'navigate'; actor: string; position: Vec3 } | { action: 'pickup' | 'drop'; actor: string; target: string } | { action: 'place'; actor: string; target: string; surfaceId?: string } | { action: 'open' | 'close'; actor: string; target: string; partName?: string }
  | { action: 'turn_on' | 'turn_off' | 'pull_out' | 'return'; actor: string; target: string }
  | { action: 'write'; actor: string; target: string; args: { text: string } };
export type BuiltinProjectEnvironmentId =
  | 'valley-common' | 'cloudland-workshop' | 'grand-urban-block' | 'magic-cabin' | 'suzhou-garden' | 'tide-harbor' | 'woodland-workshop' | 'yuanmingyuan-western-mansions'
  | 'blank-world' | 'monument-hall' | 'ruined-courtyard' | 'mistwood-sanctuary' | 'alien-frontier' | 'industrial-cabinet-lab' | 'life-district';
export interface EnvironmentProviderReference {plugin:string;version:number;sha256:string}
export type ProjectEnvironmentProvider={type:'provider';id:string;version:number;sha256:string};
export declare class EnvironmentPlugins {
  register(id:string,options:{version?:number;sha256?:string;create:(options:{scene?:unknown;renderer?:unknown;loadAssets?:boolean;signal?:AbortSignal})=>unknown|Promise<unknown>}):this;
  has(id:string):boolean;
  assertAvailable(descriptor:{plugin:string;version:number;sha256?:string}):void;
}
export declare function builtinEnvironmentPlugins():EnvironmentPlugins;
export interface ManagedSceneProject {
  schema:'agentscape.scene-project';
  schemaVersion:1|2|3;
  name:string;
  environment:{type:'builtin';id:BuiltinProjectEnvironmentId}|ProjectEnvironmentProvider;
  presentation?:{cloudPreset:'cloud-lab-cumulus'};
  style?:string;
  objects:Array<{id:string;asset:string;purposes?:ObjectPurpose[];interactionPoints?:InteractionPoint[];level:'visual'|'physical'|'interactive';transform:{position:Vec3;quaternion:[number,number,number,number];scale:number}}>;
}
export interface RuntimeSceneSnapshot {
  [field:string]:unknown;
  schema:'agentscape.scene';
  schemaVersion:1|2|3;
  metadata:{[field:string]:unknown;name:string;savedAt:string;generator:string;environment:string|null;environmentProvider?:EnvironmentProviderReference};
  objects:Array<{[field:string]:unknown;id:string;assetId:string;active?:boolean;interactionPoints?:InteractionPoint[];transform:{[field:string]:unknown;position:Vec3;quaternion:[number,number,number,number];scale:Vec3};state:Record<string,unknown>}>;
  assets:Array<Record<string,unknown>>;
}
export interface PortableSceneSnapshot extends RuntimeSceneSnapshot {
  assets:[];
}
export interface SceneStylePack {
  schema:'agentscape.style-pack';
  schemaVersion:1;
  id:string;
  version:string;
  requires:string[];
  material:{mode:'standard'|'toon'|'flat'|'ink';roughness:number;metalness:number;unsupported:'preserve'|'reject';preserveOriginal?:true};
  lighting:{ambient:number;directional:number};
  scene:{background:string;fog?:{color:string;near:number;far:number}};
  postprocessing:{exposure:number;toneMapping:'aces'|'linear';shadows:boolean};
  fallbackStyle?:string;
}
export interface SceneProjectBundle {
  schema:'agentscape.project-bundle';
  schemaVersion:1;
  project:ManagedSceneProject;
  snapshot:PortableSceneSnapshot;
  lock:{engine:string;builtins:string;content:string};
  assets:Array<{id:string;sha256:string;bytes:string;definition:Record<string,unknown>}>;
  style?:SceneStylePack;
  editable?:Array<{id:string;assetId:string;revision:number;definition:unknown;originAssetId?:string}>;
}
export interface ManagedCheckpoint { schema:'agentscape.managed-checkpoint'; schemaVersion:1; exact:false; backend:string; clock:{fixedDt:number;tick:number;time:number}; bodies:Array<{id:string;linearVelocity:Vec3;angularVelocity:Vec3;sleeping:boolean}>; bundle:SceneProjectBundle; integrity:string }

export type CommerceOrderStatus = 'pending'|'claimed'|'waiting'|'reserved'|'producing'|'ready'|'carrying'|'completed'|'cancelled';
export interface CommerceSlot { ownerId:string; itemId:string; quantity:number; capacity:number }
export interface CommerceStock extends CommerceSlot { reserved:number; available:number }
export interface CommerceRecipe {
  productId:string; stationId:string; assetId:string; inputs:Array<{itemId:string;quantity:number}>; durationTicks:number; outputOffset?:Vec3;
}
export interface CommerceOrderFields { orderId:string; customerId:string; destinationId:string; productId:string }
export interface CommerceOrder extends CommerceOrderFields { status:CommerceOrderStatus; actorId?:string; objectId?:string; finishTick?:number }
export type CommerceStatus = {configured:false} | {configured:true;tick:number;inventory:CommerceStock[];recipes:CommerceRecipe[];total:number;orders:CommerceOrder[]};
export type CommerceStatusInput = {operation:'status';orderId?:string;status?:CommerceOrderStatus;offset?:number};
export type CommerceMutation =
  | {operation:'setup';inventory:CommerceSlot[];recipes:CommerceRecipe[]}
  | {operation:'transfer';from:string;to:string;itemId:string;quantity:number;transferId:string}
  | ({operation:'create'} & CommerceOrderFields)
  | {operation:'claim'|'reserve'|'release'|'start'|'cancel';orderId:string;actorId:string}
  | {operation:'collect';orderId:string;actorId:string;objectId?:string}
  | {operation:'pickup'|'deliver';orderId:string;actorId:string;objectId:string};
export type CommerceMutationValue = CommerceStatus | CommerceOrder | {inventory:CommerceStock[]};
export type ThermalModel = 'lumped-thermal-v1'|'thermal-network-v1';
export interface ThermalEntity { id:string; model:ThermalModel; nodeCount:number; temperatureK:number }
export interface ThermalSample { temperatureK:number; internalEnergyJ:number; heatPowerW:number }
export interface ThermalState extends ThermalSample { massKg:number; heatCapacityJPerK:number }
export interface ThermalNode { id:string; partName:string; material:Record<string,unknown> }
export interface ThermalObservation {
  model:ThermalModel; evidenceKind:'simulated-lumped-thermal'; material:Record<string,unknown>; state:ThermalState;
  nodes?:Array<ThermalNode & {state:ThermalState}>; links?:Array<Record<string,unknown>>;
}
export interface ThermalSeries {
  schema:'agentscape.thermal-series'; schemaVersion:1; targetId:string; model:ThermalModel;
  units:{timeSec:'s';temperatureK:'K';internalEnergyJ:'J';heatPowerW:'W'};
  nodes:ThermalNode[]; samples:Array<{timeSec:number;nodes:Record<string,ThermalSample>}>;
}
export type ThermalExperimentInput =
  | {operation:'list'} | {operation:'inspect';targetId:string}
  | {operation:'series';targetId:string;nodeId?:string;limit?:number}
  | {operation:'setPower';targetId:string;nodeId?:string;powerW:number}
  | {operation:'run';durationSec:number};
export interface ThermalRun { elapsedSec:number; frames:number; entities:ThermalEntity[] }

/** Trusted host-owned codec. parse and migrations are pure and synchronous; only durable JSON leaves parse. */
export interface SceneExtensionCodec { id:string; version:number; parse(state:unknown):unknown; migrate?:Record<number,(state:unknown)=>unknown> }

/** Data-only bounded composition of installed asset/native-physics actions. */
export type SkillRecipeScalar=string|number|boolean|null;
export type SkillRecipeArgument=SkillRecipeScalar|readonly SkillRecipeScalar[];
export interface SkillRecipeStep {
  readonly slot:string;readonly source:'asset'|'native-physics';readonly name:string;
  readonly partName?:string;readonly args?:Readonly<Record<string,SkillRecipeArgument>>;
}
export interface SkillRecipeDocument {
  readonly schema:'agentscape.skill-recipe';readonly schemaVersion:1;readonly id:string;readonly version:string;
  readonly description:string;readonly slots:readonly string[];readonly steps:readonly SkillRecipeStep[];
}
export type SkillRecipeCriterion={readonly id:string;readonly description?:string}&(
  {readonly kind:'world-valid'}|
  {readonly kind:'object-exists';readonly targetId:string}|
  {readonly kind:'state-equals';readonly targetId:string;readonly stateKey:string;readonly value:SkillRecipeScalar;readonly source?:string}|
  {readonly kind:'interaction-verified';readonly targetId:string;readonly capability:string;readonly partName?:string;readonly source?:string}|
  ({readonly kind:'relation-exists';readonly subject:string;readonly predicate:'ON'|'NEAR'|'INSIDE'|'CONTAINS'|'SUPPORTS';readonly surfaceId?:string}&
    ({readonly object:string;readonly objectAnyOf?:never}|{readonly object?:never;readonly objectAnyOf:readonly string[]})));
declare const compiledRecipeBrand:unique symbol;
/** Opaque, immutable in-process recipe. Compiling data does not authorize execution. */
export interface CompiledSkillRecipe {
  readonly [compiledRecipeBrand]:true;readonly recipe:SkillRecipeDocument;readonly criteria:readonly SkillRecipeCriterion[];
}
export interface SkillRecipeCheck {id:string;kind:SkillRecipeCriterion['kind'];verified:boolean;reason?:string;[key:string]:unknown}
export interface SkillRecipeStepResult {
  jobId:string;target:string;source:SkillRecipeStep['source'];name:string;partName?:string;
  status:JobRef['status'];verification:'not-requested'|'verified'|'unverified';outcome:{verified:boolean;physicsVerified?:boolean;[key:string]:unknown}|null;
  evidence:unknown;diagnostics:unknown[];
}
export interface SkillRecipeResult {
  schema:'agentscape.scene-result';schemaVersion:1;operation:'interact';status:'succeeded'|'failed'|'cancelled';
  mutation:'none'|'committed'|'unknown';
  value:{recipeId:string;version:string;steps:SkillRecipeStepResult[];checks:SkillRecipeCheck[];reason?:string};
  verification:{status:'verified'|'unverified';evidence:{steps:SkillRecipeStepResult[];checks:SkillRecipeCheck[]}};
  outcome:{state:'verified'|'failed';verified:boolean;physicsVerified:boolean};
  diagnostics:Array<{code:string}>;
}
type SkillRecipeRequest=Readonly<Extract<Interaction,{action:'invoke'}>&{actor:string;source:SkillRecipeStep['source'];args:Readonly<Record<string,SkillRecipeArgument>>}>;
export interface SkillRecipeRunOptions {
  actor:string;bindings:Readonly<Record<string,string>>;
  /** Trusted host decision on each target and concrete request; no function is read from recipe data. */
  authorize:(context:{actor:string;target:string;request:SkillRecipeRequest|null})=>boolean;
  /** Optional synchronous trusted live condition, checked separately from authorization before each concrete job. */
  checkAvailability?:(context:{actor:string;target:string;request:SkillRecipeRequest})=>boolean;
  waitJob?:(context:{scene:SceneHandle;job:JobRef;signal?:AbortSignal})=>void|Promise<void>;
  signal?:AbortSignal;requirePhysics?:boolean;
}
export declare function compileSkillRecipe(input:SkillRecipeDocument,trustedCriteria:readonly SkillRecipeCriterion[]):CompiledSkillRecipe;
/** Trusted host read-only baseline. Bind the same logical slots as the actual run. */
export declare function inspectSkillRecipeCriteria(scene:SceneHandle,compiled:CompiledSkillRecipe,bindings:Readonly<Record<string,string>>):
  SceneResult<{schema:'agentscape.world-acceptance';schemaVersion:1;status:'world-incomplete'|'world-accepted';checks:SkillRecipeCheck[];verifiedCount:number;failedCount:number}>;
/** Runs through existing Scene jobs; caller owns serialization, permission policy and durable effects. */
export declare function runSkillRecipe(scene:SceneHandle,compiled:CompiledSkillRecipe,options:SkillRecipeRunOptions):Promise<SkillRecipeResult>;
export interface SceneDisplayHandle {
  refresh():Promise<'published'|'no-signal'>; clear():Promise<'published'|'no-signal'>; status():'published'|'no-signal'; dispose():void;
}
export interface ScenePianoKeysHandle {
  read():{revision:number;audioMode:'unavailable';lastPress:ScenePianoKeyProof|null;keys:Array<{id:string;midi:number;black:boolean;travel:number}>};
  dispose():void;
}
export interface ScenePianoKeyProof {
  revision:number;keyId:string;midi:number;velocity:number;travel:number;source:string;
  timbre:'silent';onset:number;released:boolean;physicsVerified:false;peak:number;cancelled?:boolean;
}
/** Trusted host binding for an existing fixed grand piano. Uses the scene simulation clock; motion only. */
export declare function mountScenePianoKeys(scene:SceneHandle,options:{id:string;actorId:string;label?:string}):ScenePianoKeysHandle;
export declare function mountSceneLampSwitch(scene:SceneHandle,options:{id:string;actorId:string;label?:string}):{read():{on:boolean;lightIntensity:number;emissiveIntensity:number};dispose():void};
/** Trusted local binding, not an actor grant. Unbind power loads before disposing the heater. */
export declare function mountSceneHeater(scene:SceneHandle,options:{id:string;watts:number;nodeId?:string}):{readPowered():boolean;setPowered(on:boolean):void;isRetired():boolean;dispose():void};

export type AcousticMaterial='metal'|'glass'|'stone'|'wood'|'plastic'|'rubber'|'fabric'|'unknown';
export type SurfaceExposure={type:'authored';exposed:boolean}|{type:'vertical-probe';localPosition:Vec3};
export interface SurfaceAcousticsSurface {id:string;exposure:SurfaceExposure;material?:AcousticMaterial;wetness?:number}
export interface SurfaceAcousticsSource {id:string;material?:AcousticMaterial;rollingRadius?:number}
export interface SurfaceAcousticsSnapshot {
  schema:'agentscape.surface-acoustics';schemaVersion:1;
  surfaces:Array<Required<SurfaceAcousticsSurface>&{assetId:string}>;
  sources:Array<Required<SurfaceAcousticsSource>&{assetId:string}>;
}
export interface SurfaceAcousticsEvent {
  kind:'sound';source:string;category:'contact.impact'|'contact.slide'|'contact.roll';radius:number;ticks:number;tick:number;
  materials:readonly AcousticMaterial[];impulse:number|null;evidenceKind:string;wetness:number;speed:number|null;
}
export interface SurfaceAcousticsHandle {
  read():{surfaces:Array<{id:string;status:'active'|'inactive'|'retired';wetness:number|null;exposed:boolean|null}>;
    sources:Array<{id:string;status:'active'|'inactive'|'retired'}>};
  snapshot():SurfaceAcousticsSnapshot;
  dispose():void;
}
/** Optional trusted host composition. Physical contact/raycast evidence, not a waveform or actor grant. */
export declare function mountSceneSurfaceAcoustics(scene:SceneHandle,options:{surfaces:SurfaceAcousticsSurface[];
  sources?:SurfaceAcousticsSource[];snapshot?:SurfaceAcousticsSnapshot;onSound?:(event:Readonly<SurfaceAcousticsEvent>)=>void}):SurfaceAcousticsHandle;
export declare const surfaceAcousticsStateCodec:{readonly id:'agentscape.surface-acoustics';readonly version:1;parse(value:unknown):SurfaceAcousticsSnapshot};

export interface WorldEvidenceRef {epoch:string;seq:number}
export interface WorldEvidenceSubject {epoch:string;id:string;incarnation:number}
export interface WorldEvidenceEntry extends WorldEvidenceRef {
  kind:string;subject:WorldEvidenceSubject;related:WorldEvidenceSubject[];tick:number;revision:number;
  parents:WorldEvidenceRef[];evidence:unknown;
}
export interface SceneProvenanceHandle {
  explain(query:{subject:string;incarnation?:number;limit?:number}):{
    epoch:string;scope:'recorded-evidence-only';closed:boolean;target:WorldEvidenceSubject|null;
    entries:WorldEvidenceEntry[];missing:WorldEvidenceRef[];dropped:number;gaps:number;truncated:boolean;latestTick:number|null
  };
  dispose():void;
}
/** Optional local owner diagnostic. Does not grant actor access or restore authority. */
export declare function mountSceneProvenance(scene:SceneHandle,options?:{limit?:number}):SceneProvenanceHandle;

export interface PlanterModel {rainMmPerHour:number;evaporationMmPerHour:number;transpirationMmPerHour:number}
export interface PlanterIrrigation {valveId:string;partName:string;flowLps:number}
export interface PlanterBed {
  id:string;exposure:SurfaceExposure;areaM2:number;capacityL:number;initialWaterL?:number;
  initialGrowth?:number;initialHealth?:number;growthSeconds?:number;stressSeconds?:number;
  lightTransmission?:number;optimumC?:number;toleranceC?:number;irrigation?:PlanterIrrigation|null;
}
export interface PlanterTank {id:string;capacityL:number;initialWaterL:number}
export interface PlanterWaterLedger {rainL:number;irrigationL:number;evaporationL:number;transpirationL:number;overflowL:number}
export interface PlanterBedState extends Omit<Required<PlanterBed>,'irrigation'> {
  assetId:string;irrigation:(PlanterIrrigation&{valveAssetId:string;closedCoordinate:number;openCoordinate:number})|null;
  waterL:number;growth:number;health:number;ageTicks:number;ledger:PlanterWaterLedger;
}
export interface PlanterTankState extends PlanterTank {assetId:string;waterL:number}
export interface PlanterSnapshot {
  schema:'agentscape.planters';schemaVersion:1;fixedDt:number;model:PlanterModel;tank:PlanterTankState|null;beds:PlanterBedState[];
}
export type PlanterBindingStatus='active'|'inactive'|'retired';
export interface PlanterBedReading extends PlanterBedState {
  status:PlanterBindingStatus;sampleAvailable:boolean;exposed:boolean|null;temperatureC:number|null;valveFraction:number|null;irrigationEnabled:boolean;
}
export interface PlanterHandle {
  read():{fault:string|null;tank:(PlanterTankState&{status:PlanterBindingStatus;available:boolean})|null;beds:PlanterBedReading[]};
  setIrrigationEnabled(id:string,enabled:boolean):void;
  quiesce():void;snapshot():PlanterSnapshot;dispose():void;
}
/** Trusted local optional water balance and gameplay growth. Fresh host irrigation approval is separate from physical valve actions. */
export declare function mountScenePlanters(scene:SceneHandle,options:{beds:PlanterBed[];tank?:PlanterTank|null;model?:Partial<PlanterModel>;snapshot?:PlanterSnapshot}):PlanterHandle;
export declare const planterStateCodec:{readonly id:'agentscape.planters';readonly version:1;parse(value:unknown):PlanterSnapshot};

export declare function convertScenePackageToArchive(input:SceneProjectBundle|string|Uint8Array|ArrayBuffer|Blob):Promise<Uint8Array>;
export declare function compressAssetGLB(options:{bytes:Uint8Array;signal?:AbortSignal}):Promise<{codec:'meshopt';status:'compressed'|'unchanged';bytes:Uint8Array;sourceHash:string;sha256:string;beforeBytes:number;afterBytes:number;reason?:string}>;
export interface SceneHandle {
  /** Local presentation only: authored environment display, no raw object access or MCP operation. */
  attachDisplay(options:{id:string;width:number;height:number;capture:(signal:AbortSignal)=>Promise<Blob>}):SceneDisplayHandle;
  readonly extensionState:{get(id:string):unknown;set(id:string,state:unknown,options?:{required?:boolean;expectedRevision?:number}):Promise<void>};
  registerEntity(definition: ProjectEntityDefinition): () => void;
  registerAction(definition: ProjectActionDefinition): () => void;
  /** Trusted local browser only. Explicit host gesture enables spatial audio on an existing managed entity. */
  enableSpatialAudio(target:string,options?:{bus?:'music'|'ambience'|'sfx'|'voice';refDistance?:number;rolloffFactor?:number}):Promise<{audio:NativeAudioRuntime;listener:any;object:any;release():void}>;
  /** Subscribe to the existing fixed simulation clock; never starts a second render loop. */
  subscribeSimulationStep(listener:(dt:number)=>void):()=>void;
  registerStateMachine(definition: ProjectStateMachineDefinition): ProjectStateMachineHandle;
  actors():{agents:Array<{id:string;position:Vec3|null}>;selected:string|null};
  listPortals():PortalLink[];
  observeAgents(input:AgentPerceptionInput):AgentPerceptionBatch;
  previewNavigation(input:{actor:string;position:Vec3}):Promise<NavigationPreview>;
  inspectPhysics(input:{id:string}):PhysicsObservation;
  diagnoseNavigation(input:{actor:string;position:Vec3}):Promise<{status:string;actor:string;position:Vec3;revision:number;current:{reachable:boolean;reason?:string|null;path:Vec3[]};candidates:Array<{objectId:string;partName:string;source?:string;action:string;target?:number;eligibility:{eligible:boolean;reason?:string};actorEligibility:{eligible:boolean;reason?:string|null;approachChecked?:boolean;pose?:{position:Vec3;routeCost:number|null}};counterfactual:{provisional:true;assumption:string;reachable:boolean;finalDistance?:number|null;progress?:NavigationRecoveryProgress}}>;recommendation:{interaction:Interaction;provisional:true;then:{actor:string;position:Vec3};progress?:NavigationRecoveryProgress;instruction:string}|null;actionRoute?:ProjectActionRoute}>;
  selectActor(actor:string):{agents:Array<{id:string;position:Vec3|null}>;selected:string|null};
  prepareAsset(input:Omit<GLBInput,'review'>):Promise<CapabilityProposal>;
  /** Temporary Rapier tests of source-bound hypotheses; never authorizes actions. */
  screenAsset(input:Omit<GLBInput,'review'> & {proposalId:string;hypothesisIds?:string[]}):Promise<KinematicScreen>;
  inspect(target: string, options?: { actor?: string }): ObjectAffordances | ProjectEntityObservation;
  /** Object-only page in live insertion order. Restart after mutations; no global graph work. */
  observe(options: { actor?: string; offset?: number; limit: number }): { schema: 'agentscape.scene-object-page'; schemaVersion: 1; revision: number; total: number; offset: number; nextOffset: number | null; objects: Array<{ id: string; type: string; asset: string; position: Vec3; state: Record<string, unknown>; transform: Transform; physicsRegistered: boolean }> };
  observe(options?: { actor?: string }): { schema: string; schemaVersion: 1; revision: number; actors: ReturnType<SceneHandle['actors']>; portals:PortalLink[]; style: Record<string, unknown> | null; presentation:ScenePresentation|null; cloudDisplay?:'active'|'pending'|'default-sky'|'not-rendered'; affordances: AffordanceListing; project: { total: number; entities: ProjectEntityObservation[] }; objects: Array<{ id: string; type: string; asset: string; position: Vec3; state: Record<string, unknown>; transform: Transform; physicsRegistered: boolean }>; relations: unknown[] };
  addModel(input: ModelInput, options?:{signal?:AbortSignal;renderOnly?:boolean}): Promise<SceneResult>;
  setTransform(input: { id: string; transform: Transform }): Promise<SceneResult>;
  remove(input: { id: string }): Promise<SceneResult>;
  replaceAsset(input: { id: string; asset: string; level?: CapabilityLevel }): Promise<SceneResult>;
  /** Shared stock and orders. Mutations require a unique requestId; status is read-only. */
  commerce(input:CommerceStatusInput):Promise<SceneResult<CommerceStatus>>;
  commerce(input:CommerceMutation,options:{requestId:string;expectedRevision?:number}):Promise<SceneResult<CommerceMutationValue>>;
  commerce(input:CommerceStatusInput|CommerceMutation,options:{requestId:string;expectedRevision?:number}):Promise<SceneResult<CommerceMutationValue>>;
  thermalExperiment(input:{operation:'list'}):Promise<SceneResult<ThermalEntity[]>>;
  thermalExperiment(input:{operation:'inspect';targetId:string}):Promise<SceneResult<ThermalObservation>>;
  thermalExperiment(input:{operation:'series';targetId:string;nodeId?:string;limit?:number}):Promise<SceneResult<ThermalSeries>>;
  thermalExperiment(input:{operation:'setPower';targetId:string;nodeId?:string;powerW:number}):Promise<SceneResult<ThermalState>>;
  thermalExperiment(input:{operation:'run';durationSec:number}):Promise<SceneResult<ThermalRun>>;
  thermalExperiment(input:ThermalExperimentInput):Promise<SceneResult<ThermalEntity[]|ThermalObservation|ThermalSeries|ThermalState|ThermalRun>>;
  npc(input:{operation:'catalog';actorId:string},options?:{expectedRevision?:number}):Promise<SceneResult<NpcPlanCatalog>>;
  npc(input:{operation:'preview';actorId:string;config:NpcConfig},options?:{expectedRevision?:number}):Promise<SceneResult<NpcPlanPreview>>;
  npc(input:{operation:'repair-context';actorId:string},options?:{expectedRevision?:number}):Promise<SceneResult<NpcRepairContext>>;
  npc(input:{operation:'preview-repair';actorId:string;proposal:NpcRepairProposal},options?:{expectedRevision?:number}):Promise<SceneResult<NpcRepairPreview>>;
  npc(input:{operation:'replay';action:'start'|'stop'|'read'},options?:{expectedRevision?:number}):Promise<SceneResult<NpcReplayArchive|null>>;
  npc(input:NpcCommand,options?:{requestId?:string;expectedRevision?:number}):Promise<SceneResult<NpcStatus>>;
  keyframes(input:KeyframeCommand,options?:{requestId?:string;expectedRevision?:number}):Promise<SceneResult<KeyframeStatus>>;
  subscribeKeyframes(listener:(event:unknown)=>void):()=>void;
  prefab(input:PrefabCapture):Promise<SceneResult<PrefabDocument>>;
  prefab(input:PrefabInstantiate):Promise<SceneResult<PrefabInstance>>;
  prefab(input:PrefabPreflight):Promise<SceneResult<PrefabPreflightReport>>;
  apply(input: { requestId?: string; expectedRevision?: number; operations: Edit[] }): Promise<SceneResult>;
  interact(input: Interaction, options?: { expectedRevision?: number }): JobRef;
  getJob(id: string): JobRef & { result: SceneResult | null };
  waitJob(id: string): Promise<JobRef & { result: SceneResult | null }>;
  cancelJob(id: string): JobRef & { cancellationRequested: boolean };
  verify(criteria?: unknown[]): SceneResult;
  snapshot():RuntimeSceneSnapshot;
  saveBudget(): { resourceCount:number; resourceLimit:number; resourceBytesLimit:number; resourceFileBytesLimit:number; documentBytesLimit:number; canSaveByCount:boolean; recommendedFormat:"project"|"world" };
  saveCheckpoint(): Promise<SceneResult<ManagedCheckpoint>>;
  save(): Promise<SceneResult<SceneProjectBundle>>;
  /** Portable ZIP with raw content-addressed GLBs; legacy save() remains JSON. */
  saveArchive():Promise<SceneResult<Uint8Array>>;
  /** Write portable ZIP chunks with backpressure, one asset at a time. Caller owns writer finalization. */
  saveArchiveTo(writer:{write(data:Uint8Array):Promise<unknown>},options?:{signal?:AbortSignal}):Promise<SceneResult<{bytes:number;resources:number}>>;
  importProject(input:SceneProjectBundle|string|Uint8Array|ArrayBuffer|Blob):Promise<SceneResult>;
  exportWorld(storage:WorldStorage,writer?:{write(data:Uint8Array):Promise<unknown>},options?:{name?:string;linked?:boolean;baseRoot?:WorldBlockRef;signal?:AbortSignal}):Promise<SceneResult<WorldBlockRef>>;
  prepareWorld(storage:WorldStorage,root:WorldBlockRef,options?:{active?:'none'|'saved'|'bounded';maxActiveEntities?:number;signal?:AbortSignal;delivery?:WorldDelivery}):Promise<PreparedWorld>;
  importWorld(storage:WorldStorage,source:AsyncIterable<Uint8Array>,options?:{active?:'none'|'saved'|'bounded';maxActiveEntities?:number;signal?:AbortSignal;delivery?:WorldDelivery}):Promise<SceneResult>;
  setStyle(style: string | SceneStylePack | Record<string, unknown>, options?: { fallback?: 'reject' | 'declared' }): Promise<SceneResult>;
  frame(timestamp: number): void; step(): unknown; close(): void;
}
export interface NativeSceneOptions {
  extensionCodecs?:SceneExtensionCodec[];
  /** Nonfatal host binding and collision listener diagnostics. Defaults to console.warn. */
  onDiagnostic?: (diagnostic:NativeDiagnostic)=>void;
  /** Synchronous fixed simulation tick, before native kinematic sync and the physics solver. */
  onFixedStep?: (dt: number, tick: number) => void;
  scene: any; camera: any; renderer: any; three?: any; name?: string;
  environmentId?: string; colliders?: Record<string, unknown>[]; navigationRoot?: any;
  portals?:Array<Omit<PortalLink,'label'|'entryRadius'> & {label?:string;entryRadius?:number}>;
  /** Authored single-lane world-space bounds and off-lane waiting areas. */
  trafficPassages?: Array<{id:string;min:Vec3;max:Vec3;waitingAreas:Array<{min:Vec3;max:Vec3}>;margin?:number}>;
  /** Discover validated straight, axis-aligned static passages when no authored gates or navigation proxy are supplied. */
  autoTrafficPassages?: boolean;
  /** Static mesh or group roots; share collision triangles with native navigation. */
  staticMeshes?: any[]; walkableMesh?: any; hostProjectId?: string; hostRevision?: string;
  assetModule?: any; audioListener?: any; audioThree?: any; autoStart?: boolean; codeExecutor?: any; codeGLTFLoader?: any; assetBaseUrl?: string | null;
  onAttach?: (context: NativeSceneAttachContext) => void | Promise<void>;
}
export interface NativeSceneComponent { id: string; object: any; remove(): boolean }
export interface AudioNoteOptions {
  frequency: number;
  duration?: number;
  gain?: number;
  startAt?: number;
  waveform?: 'sine' | 'square' | 'sawtooth' | 'triangle';
}
export type InstrumentNote = number | AudioNoteOptions;
export interface NativeAudioNote { entityId: string; stop(): boolean }
export interface NativeAudioInstrument {
  play(note: string | AudioNoteOptions, options?: Partial<AudioNoteOptions>): NativeAudioNote;
  trigger(note: string | AudioNoteOptions, options?: Partial<AudioNoteOptions>): NativeAudioNote;
  dispose(): void;
}
export interface NativeSampleBankNote extends Omit<AudioNoteOptions,'frequency'> {
  midi: number;
  velocity?: number;
  frequency?: number;
}
export interface NativeSampleBankInstrument {
  play(note: NativeSampleBankNote | AudioNoteOptions, options?: Partial<NativeSampleBankNote>): NativeAudioNote;
  trigger(note: NativeSampleBankNote | AudioNoteOptions, options?: Partial<NativeSampleBankNote>): NativeAudioNote;
  dispose(): void;
}
export interface NativeSampleZone {
  buffer: AudioBuffer;
  rootMidi: number;
  keyRange?: [number,number];
  velocityRange?: [number,number];
}
export type AudioBus = 'music' | 'ambience' | 'sfx' | 'voice';
export interface NativeSoundSlot { play(options?:{at?:number;fade?:number}):void; fadeOut(at:number,duration:number):void; pause():void; stop():void }
export interface NativeAudioRuntime {
  attachInstrumentOutput(entityId:string,onClose:()=>void):{input:AudioNode;stereoInput:AudioNode;release():void};
  createSampleInstrument(entityId:string, bytes:ArrayBuffer, options?:{rootMidi?:number}):Promise<NativeAudioInstrument>;
  createSampleBankInstrument(entityId:string, zones:ReadonlyArray<NativeSampleZone>):NativeSampleBankInstrument;
  createMusicDirector(states:Record<string,NativeSoundSlot>, options?:{bpm?:number;fade?:number}):{transition(name:string):void;stop():void};
  setBusVolume(bus:AudioBus, volume:number):void;
  loadSlot(entityId:string, name:string, bytes:ArrayBuffer, options?:{loop?:boolean}):Promise<NativeSoundSlot>;
  scheduleNote(entityId: string, note: AudioNoteOptions): NativeAudioNote;
  createInstrument(entityId: string, options?: {
    notes?: Record<string, InstrumentNote>;
    duration?: number;
    gain?: number;
    waveform?: AudioNoteOptions['waveform'];
  }): NativeAudioInstrument;
}
export interface NativeSceneAttachContext {
  scene: NativeSceneHandle;
  native: NativeSceneNative;
  three: any;
}
export type NativeCollider = { shape:'box'; halfExtents:Vec3; translation?:Vec3; rotation?:[number,number,number,number] } | { shape:'capsule'|'cylinder'; radius:number; halfHeight:number; translation?:Vec3; rotation?:[number,number,number,number] };
export interface NativeArticulationPart {
  node:string; parent?:'$root';
  physics:{body:'dynamic';mass:number;friction?:number;colliders:NativeCollider[]};
  joint:{type:'revolute'|'prismatic';axis:Vec3;limits:[number,number];parentAnchor?:Vec3;childAnchor?:Vec3;motor?:{stiffness:number;damping:number}};
}
export interface NativeSceneComponentInput {
  id: string; object: any; parent?: any;
  tags?: string[];
  semantic?: { category?: string; label?: string; description?: string; read?: () => Record<string, unknown>; capabilities?: string[] } | null;
  audio?: boolean; audioOptions?: { bus?: AudioBus; refDistance?: number; rolloffFactor?: number };
  surfaces?:Array<{id:string;localPosition:Vec3;size:[number,number]}>;
  physics?: { body: 'fixed' | 'dynamic' | 'kinematic'; mass?: number; friction?: number; carryable?: boolean; manipulable?: boolean;
    lockTranslation?:[boolean,boolean,boolean];lockRotation?:[boolean,boolean,boolean];
    colliders: 'mesh-bounds' | Array<{ shape: 'box'; halfExtents: Vec3; translation?: Vec3; rotation?: [number, number, number, number] } |
      { shape: 'capsule' | 'cylinder'; radius: number; halfHeight: number; translation?: Vec3; rotation?: [number, number, number, number] }> } | null;
  /** Explicit, independent dynamic links of a fixed, bound root (max 16). */
  parts?:Record<string,NativeArticulationPart>;
  actions?: Array<Omit<ProjectActionDefinition, 'target'>>;
}
export interface TimelineEnvironmentState {
  weather:'clear'|'rain'|'snow'|'fog'|'storm'|'dust';daylight:number;
  wind?:Vec3; precipitation?:number; humidity?:number; temperatureC?:number; sunAzimuth?:number; sunElevation?:number; cloudSeed?:number;
}
export type WorldCue =
  | ({kind:'environment'} & TimelineEnvironmentState)
  | {kind:'sound';source:string;category:string;radius:number;ticks:number};
export interface HeardSound {
  source:string; category:string; distance:number; direction:Vec3; audibility:number; occluded:boolean;
}
export interface NativeSceneNative {
  /** Cloned static definitions, never live queues or claims. */
  trafficPassages(): NonNullable<NativeSceneOptions['trafficPassages']>;
  timeline:{
    readonly tick:number;
    readonly environment:TimelineEnvironmentState;
    schedule(tick:number,cue:WorldCue):()=>void;
    observeSounds(observerId:string):HeardSound[];
    onCue<K extends WorldCue['kind']>(kind:K,handler:(cue:Extract<WorldCue,{kind:K}>&{tick:number})=>void):()=>void;
  };
  scene: any; camera: any; renderer: any; root: any; audio: NativeAudioRuntime | null;
  addComponent(input: NativeSceneComponentInput): NativeSceneComponent;
  probeJoint(input:{nodePath:string;objectUuid:string;proposedMass:number}):Promise<{
    status:'joint-probed';successful:number;executable:false;physicsVerified:false;obstacleMeshes:number;movingColliders:number;
    trials:Array<{origin:string;travel:number;passed:boolean;reversible:boolean;baselinePenetrations:number;baselineDepth:number;
      initialContacts:Array<{movingCollider:number;depth:number;obstacle:{objectUuid:string;name:string;nodePath:string}}>;
      joint:{type:'prismatic'|'revolute';axis:Vec3;childAnchor:Vec3;parentAnchor:Vec3;limits:[number,number]};
      actions:Array<{target:number;coordinate:number;moved:boolean;settled:boolean;reached:boolean;failures:string[]}>}>;
  }>;
  bindProbedJoint(input:{id:string;partName?:string;fixedSiblingUuids?:string[];report:Awaited<ReturnType<NativeSceneSession['scene']['native']['probeJoint']>>;trialIndex:number}):NativeSceneComponent;
  bindScannedCarryable(input:{id:string;nodePath:string;objectUuid:string;mass:number}):NativeSceneComponent;
  bindComponent(input: NativeSceneComponentInput): NativeSceneComponent;
  semantics: {scan:NativeSceneObserver['semantics'];review:NativeSceneObserver['reviewSemantic']};
  analyzePhysics(object: any): {status:'physics-candidate';objectUuid:string;colliderSource:'mesh-bounds';colliders:Array<{shape:'box';halfExtents:Vec3;translation:Vec3;rotation:[number,number,number,number]}>;meshCount:number;vertexCount:number;physicsVerified:false;limitations:string[]};
}
export interface NativeOverlayPrepared {
  summary: unknown;
  commit(): Promise<unknown>;
  dispose(): void;
}
export interface NativeSceneHandle extends SceneHandle {
  saveOverlay(storage: WorldStorage, options?: { name?: string; signal?: AbortSignal }): Promise<WorldBlockRef & {kind:'native-overlay'}>;
  prepareOverlay(storage: WorldStorage, root: WorldBlockRef & {kind:'native-overlay'}, options?: {signal?:AbortSignal;active?:'saved'|'none'|'bounded';maxActiveEntities?:number}): Promise<NativeOverlayPrepared>;
  restoreOverlay(storage: WorldStorage, root: WorldBlockRef & {kind:'native-overlay'}, options?: {signal?:AbortSignal;active?:'saved'|'none'|'bounded';maxActiveEntities?:number}): Promise<unknown>;
  exportOverlay(storage: WorldStorage, root: WorldBlockRef & {kind:'native-overlay'}, writer: {write(bytes:Uint8Array):Promise<unknown>}, options?: {signal?:AbortSignal}): Promise<unknown>;
  importOverlay(storage: WorldStorage, source: AsyncIterable<Uint8Array>, options?: {signal?:AbortSignal}): Promise<WorldBlockRef & {kind:'native-overlay'}>;
}
export interface NativeSceneSession {
  scene: NativeSceneHandle & { native: NativeSceneNative;
    capabilities: { mode: 'native-scene'; threeRevision: string; sourceConversion: false;
      ownsRenderer: false; nativeProjectSave: false; nativeOverlayPersistence: boolean; environmentColliders: number; navigationRegistered: boolean; navigationSource:'explicit-proxy'|'physics-colliders'; audio: boolean } };
  world: any;
  close(): void;
}
/** Trusted local native-host composition. No automatic actor action or remote grant. */
export interface NativeCarrierConfig {
  platformId:string;cargoIds:string[];actorId:string;from:Vec3;to:Vec3;durationSeconds:number;
  exits?:{from?:Vec3;to?:Vec3};maxDriftM?:number;
}
export interface NativeCarrierSnapshot {
  schema:'agentscape.native-carrier';schemaVersion:1;config:Required<NativeCarrierConfig>;dock:'from'|'to';
}
export interface NativeCarrierResult {
  ok:true;phase:'done';dock:'from'|'to';position:Vec3;actor:Vec3;cargo:Array<{id:string;position:Vec3;supported:boolean}>;
  contactTicks:number;motionTicks:number;maxDriftM:number;cargoPhysicsVerified:true;actorEvidence:'kinematic-sweep-and-support';physicsVerified:false;
}
export interface NativeCarrierHandle {
  begin(destination:'from'|'to',options?:{signal?:AbortSignal;recover?:boolean}):Promise<NativeCarrierResult>;
  update(dt:number,tick:number):boolean;
  verifyArrival(destination:'from'|'to'):{verified:boolean;physicsVerified:false;kind:string;cargoPhysicsVerified?:boolean;contactTicks?:number;positions?:unknown};
  read():{state:'closed'|'stale'|'moving'|'stalled'|'from'|'to';phase:string|null;owner:string|null;position:Vec3|null;last:unknown};
  snapshot():NativeCarrierSnapshot;dispose():void;
}
export declare function mountNativeCarrier(host:NativeSceneSession,config:NativeCarrierConfig,options?:{snapshot?:NativeCarrierSnapshot}):NativeCarrierHandle;
export declare const nativeCarrierStateCodec:{readonly id:'agentscape.native-carrier';readonly version:1;parse(value:unknown):NativeCarrierSnapshot};
/** Native, rig-based kinematic seat. Call update from onFixedStep; dispose before session.close(). */
export interface SeatPostureState {
  posture:string; seatId:string|null; actorPosition:Vec3|null;
  evidence: {supported:boolean; physicsContact:false; loadBearingVerified:false} | null;
}
export declare function createSeatPosture(session:NativeSceneSession, options:{
  actorId:string; seatId:string; slot:{localPosition:Vec3; width:number; depth:number; localRotation?:[number,number,number,number]; floorOffset?:number; standingOffset?:number};
}):{
  read():SeatPostureState; approachPosition():Vec3; update(dt:number,tick:number):void; dispose():void;
  sit(options?:{signal?:AbortSignal}):Promise<SeatPostureState>; stand(options?:{signal?:AbortSignal}):Promise<SeatPostureState>;
};
/** Bind a trusted native scene. Save/import/style takeover are explicitly unsupported. */
export declare function attachNativeScene(options: NativeSceneOptions): Promise<NativeSceneSession>;
export interface NativeSceneCandidate { id: string; scene: any; camera: any; renderer: any; renders: number; source?:'fiber'; isActive?:()=>boolean }
export declare function recordFiberSource(object:unknown,source:{entry:string;variable:string;line:number}):void;
export declare function createFiberCanvas<C>(react:{createElement:Function;forwardRef:Function;useRef:Function;useLayoutEffect:Function},fiber:{Canvas:C;useThree:Function;useFrame:Function}):C;
export declare function observeNativeRenderer(renderer: any): () => void;
export declare function listNativeScenes(): NativeSceneCandidate[];
export declare function subscribeNativeScenes(listener: (candidate: NativeSceneCandidate) => void): () => void;
export declare const AgentScape: { attach: typeof attachNativeScene; extend: typeof import('./core.js').attach; openProject: typeof openCodeProject; open(options?: { extensionCodecs?:SceneExtensionCodec[]; hasPurposeRecipe?:(reference:{recipe:string;version:string})=>boolean; plugins?:EnvironmentPlugins; canvas?: string | HTMLElement; project?: unknown; bundle?: unknown; checkpoint?: ManagedCheckpoint|string; environment?: string; autoStart?: boolean; rendererMode?: 'auto' | 'webgpu' | 'webgl2' | 'webgl-legacy'; pixelRatioScale?: number; assetBaseUrl?: string|null; codeExecution?:CodeExecutionOptions }): Promise<SceneHandle> };

export interface ProjectEntityDefinition { id: string; label?: string; description?: string; object?: any; attachTo?:'runtime'; read?: () => Record<string, unknown> }
export interface ProjectActionContext { actor?: string; target: string; object: any; signal?: AbortSignal }
export interface ProjectNavigationLink { entry:Vec3; exit:Vec3; cost:number; args?:Record<string,unknown> }
export interface ProjectActionRoute {
  schema:'agentscape.project-action-route';schemaVersion:1;actor:string;reachable:boolean;reason:string|null;
  executionVerified:false;queryCount:number;optimalWithinSnapshot:boolean;score?:number;availableLinks?:number;buildVersion?:number;
  legs:Array<{kind:'walk'|'action';from:Vec3;to:Vec3;cost:number;interaction:Interaction;requiresLiveVerification:true;target?:string;name?:string}>;
  recommendation?:Interaction|null;
}
export interface ProjectActionDefinition {
  target: string; name: string; description?: string; parameters?: Record<string, unknown>;
  /** Opt-in resident action: visible sit or own available stand. Host verification is required. */
  actorAccess?: 'visible'|'self';
  /** Default 60s; null disables automatic cancellation for long-running project actions. */
  timeoutMs?:number|null;
  execute(args: any, context: ProjectActionContext): unknown | Promise<unknown>;
  available?(context: ProjectActionContext): boolean;
  /** Synchronous, read-only directed navigation link. Requires an action verifier; null means unavailable. */
  route?(context: ProjectActionContext): ProjectNavigationLink|null;
  verify?(evidence: {args:any;before:Record<string,unknown>;after:Record<string,unknown>;value:unknown}, context:ProjectActionContext): boolean | {verified:boolean;[key:string]:unknown} | Promise<boolean | {verified:boolean;[key:string]:unknown}>;
}
export type MachineValue = string | number | boolean | null;
export interface MachineCondition {
  field:string;op:'eq'|'ne'|'lt'|'lte'|'gt'|'gte';value?:MachineValue;other?:string;
}
export interface MachineEffect {field:string;op:'set'|'add';value:MachineValue}
export interface ProjectMachineTransition {
  name:string;description?:string;expose?:boolean;when?:MachineCondition[];effects:MachineEffect[];
}
export interface ProjectMachineTimer {
  field:string;rate:number;max:number;when?:MachineCondition[];onComplete?:string;
}
export interface ProjectStateMachineDefinition {
  id:string;label?:string;description?:string;object?:any;attachTo?:'runtime';
  initialState:Record<string,MachineValue>;transitions?:ProjectMachineTransition[];
  controls?:Array<{field:string;on:string;off:string;when?:MachineCondition[]}>;
  ranges?:Record<string,{min:number;max:number}>;timers?:ProjectMachineTimer[];
  onChange?(next:Record<string,MachineValue>,previous:Record<string,MachineValue>,meta:{kind:string;name?:string;seconds?:number;completed?:string[]}):void;
  verifyVisual?(state:Record<string,MachineValue>,context:{object:any;kind:string}):boolean;
}
export interface ProjectStateMachineHandle {
  read():Record<string,MachineValue>;
  advance(seconds:number):{changed:boolean;state:Record<string,MachineValue>;completed?:string[]};
  dispose():void;
}
export interface CodeProjectMachineSnapshot {
  schema:'agentscape.project-machine-state';schemaVersion:1;entities:Record<string,Record<string,MachineValue>>;
}
export interface NativeJointObservation {
  partName:string;node:string;parent:'$root';type:'revolute'|'prismatic';axis:Vec3;limits:[number,number];coordinate:number|null;motorTarget:number|null;moving:boolean;
}
export interface NativePhysicsObservation {
  joints:NativeJointObservation[];
  source:'native-physics';colliderSource:'declared'|'mesh-bounds';transformAuthority:'host'|'physics';
  state:{registered:boolean;manipulable:boolean;carryable:boolean;held:boolean;heldById:string|null;body:'fixed'|'dynamic'|'kinematic'|null;mass:number|null;colliderCount:number;positionX?:number;positionY?:number;positionZ?:number;linearSpeed?:number;angularSpeed?:number;sleeping?:boolean};
  position:Vec3|null;rotation:[number,number,number,number]|null;surfaces:Array<{id:string;localPosition:Vec3;size:[number,number]}>;physicsVerified:false;
}
export interface ProjectEntityObservation {
  physics?:NativePhysicsObservation;
  schema:'agentscape.project-entity';schemaVersion:1;source:'project';id:string;label:string;description:string;state:Record<string,unknown>;physicsVerified:false;
  actions:Array<{action:'custom';name:string;description:string;parameters:Record<string,unknown>;execution:'project-action';available:boolean;verification:'project-defined'|'unverified'}|{action:'push'|'drag'|'rotate'|'pickup'|'place'|'drop'|'slide'|'rotateJoint';source:'native-physics';partName?:string;execution:'interaction';parameters:Record<string,unknown>;available:boolean|null;reason?:string|null;verification:'rigid-body-force'|'rigid-body-torque'|'kinematic-anchor'|'dynamic-settle'|'solver-contact+spatial-geometry'|'joint-motor';graspVerified:false}>;
  capabilities?:SemanticCapability[];attachedTo?:'runtime';providers?:string[];stateProviders?:Record<string,Record<string,unknown>>;stateConflicts?:string[];
}
export interface CodeProject {
  schema:'agentscape.code-project';schemaVersion:1;id:string;name:string;source:string;
  resources?:Record<string,{mime:string;base64:string}>;state?:unknown;runtime?:unknown;
  machines?:CodeProjectMachineSnapshot;integrity?:string;
  semanticReviews?:{version:1;sourceHash:string;entries:Array<{key:string;geometry:string;label:string;category:string}>};
}
export interface NativePhysicsRestoreReport {
  restored:number;skipped:Array<{id:string;reason:'BINDING_CHANGED_OR_MISSING'|'NEW_BINDING'}>;
}
export interface CodeProjectSession {
  nativeRestore:NativePhysicsRestoreReport|null;
  semanticRestore:{restored:number;skipped:Array<{label:string;reason:string}>}|null;
  scene:SceneHandle & {native:NativeSceneSession['scene']['native'];capabilities:Record<string,unknown>};world:any;
  frame(timestamp:number):void;save():Promise<SceneResult<CodeProject>>;close():void;
}
export declare function parseCodeProject(input:unknown,options?:{maxBytes?:number}):Promise<CodeProject>;
export declare function openCodeProject(options:{extensionCodecs?:SceneExtensionCodec[];project:CodeProject|string;container?:HTMLElement|null;authorized?:boolean;autoStart?:boolean;maxBytes?:number;assetBaseUrl?:string}):Promise<CodeProjectSession>;
export declare function parseSceneProject(input: unknown): ManagedSceneProject;
export declare const recipeSchema: { parse(input: unknown): unknown };
export declare const assetPackageSchema: { parse(input: unknown): unknown };
export declare const stylePackSchema: { parse(input: unknown): unknown };
export declare const officialStylePacks: Readonly<Record<'ink' | 'realistic' | 'toon' | 'low-poly', Record<string, unknown>>>;

export interface WorldBlockRef { hash:string;bytes:number;kind?:string }
export interface WorldLock {
  schema:'agentscape.world-lock'; version:1;
  root:WorldBlockRef & {kind:'world'};
  npm:{lockfileVersion:2|3;sha256:string;direct:Array<{name:string;version:string}>};
}
export interface WorldDelivery { lock:unknown; packageLock:Uint8Array }
export declare function createWorldLock(root:WorldBlockRef,packageLock:Uint8Array):WorldLock;
export declare function verifyWorldLock(lock:unknown,root:WorldBlockRef,packageLock:Uint8Array):void;
export declare class MemoryWorldBlocks implements WorldBlockBackend {
  constructor(options?:{maxBytes?:number});
  read(hash:string,expectedBytes:number):Promise<Uint8Array>;
  write(hash:string,bytes:Uint8Array):Promise<void>;
}
export interface WorldBlockBackend {
  /** Host guarantee: write validates the hash and durably stores exact immutable bytes. */
  readonly verifiedWrites?:boolean;
  read(hash:string,expectedBytes:number):Promise<Uint8Array>;
  write(hash:string,bytes:Uint8Array):Promise<void>;
  createDigest?():{update(bytes:Uint8Array):void;digestHex():string};
}
export interface PreparedWorld { summary:{entities:number;assets:number;activeEntities:number;dormantEntities:number;environment:string};commit():Promise<unknown>;dispose():void }
export declare class WorldStorage {
  constructor(backend:WorldBlockBackend);
  hashBytes(bytes:Uint8Array):string;
  put(bytes:Uint8Array,options?:{signal?:AbortSignal;expectedHash?:string}):Promise<WorldBlockRef>;
  read(ref:WorldBlockRef,options?:{signal?:AbortSignal}):Promise<Uint8Array>;
  putResource(source:AsyncIterable<Uint8Array>|Iterable<Uint8Array>,options?:{format?:string;signal?:AbortSignal;preserveChunks?:boolean}):Promise<WorldBlockRef>;
  resource(ref:WorldBlockRef,options?:{signal?:AbortSignal}):AsyncIterable<Uint8Array>;
  resourceRange(ref:WorldBlockRef,options?:{start?:number;endExclusive?:number;signal?:AbortSignal}):AsyncIterable<Uint8Array>;
}
export declare class WorldDirectory implements WorldBlockBackend {
  constructor(directory:FileSystemDirectoryHandle);
  read(hash:string,expectedBytes:number):Promise<Uint8Array>;
  write(hash:string,bytes:Uint8Array):Promise<void>;
}
export declare function blobChunks(blob:Blob,options?:{signal?:AbortSignal}):AsyncIterable<Uint8Array>;

export interface NativeOverlayHeadStore {
  read():Promise<WorldBlockRef | null>;
  publish(expected:WorldBlockRef | null,root:WorldBlockRef):Promise<WorldBlockRef>;
}
export declare class MemoryNativeOverlayHeadStore implements NativeOverlayHeadStore {
  constructor();
  read():Promise<WorldBlockRef | null>;
  publish(expected:WorldBlockRef | null,root:WorldBlockRef):Promise<WorldBlockRef>;
}
export declare class IndexedDBNativeOverlayHeadStore implements NativeOverlayHeadStore {
  constructor(options:{key:string;databaseName?:string});
  read():Promise<WorldBlockRef | null>;
  publish(expected:WorldBlockRef | null,root:WorldBlockRef):Promise<WorldBlockRef>;
}
export interface NativeOverlayCheckpoint {
  readLatest():Promise<WorldBlockRef | null>;
  saveLatest(options?:{name?:string;signal?:AbortSignal}):Promise<WorldBlockRef>;
  restoreLatest(options?:{signal?:AbortSignal;active?:'saved'|'none'|'bounded';maxActiveEntities?:number}):Promise<WorldBlockRef | null>;
}
export declare function createNativeOverlayCheckpoint(scene:NativeSceneHandle,storage:WorldStorage,heads:NativeOverlayHeadStore):NativeOverlayCheckpoint;
export declare function openNativeOverlayCheckpoint(scene:NativeSceneHandle,storage:WorldStorage,heads:NativeOverlayHeadStore,options?:{restore?:boolean}):Promise<NativeOverlayCheckpoint>;

/** Runtime-local path and identity. Re-observe after native tree changes. */
export interface NativeObjectReference { nodePath: string; objectUuid: string }
export interface NativeObservedObject extends NativeObjectReference { name: string; type: string; visible: boolean; childCount: number }
export type NativeObserverView = {position:Vec3;target:Vec3;fov?:number} | {nodePath:string;objectUuid?:string;direction?:Vec3;fov?:number;padding?:number};
export interface NativeSemanticItem {
  code?:{entry:string;variable:string;line:number;actions:string[]};
  geometryHint?:{category:'door';source:'vertical-panel-edge-pivot';edgeOffset:number;axis:Vec3;pivot:Vec3;executable:false;physicsVerified:false};
  instanceCount?:number;type:string;visible:boolean;children:number;worldPosition:Vec3;materials:string[];
  evidence:Array<{source:string;category:string;confidence:number}>;
  bounds:null|{scope:'mesh'|'descendants';min:Vec3;max:Vec3;size:Vec3;flatHorizontal:boolean};
  nodePath:string;objectUuid:string;parentPath:string;name:string;label:string;category:string;source:string;confidence:number;
  candidates:Array<{action:string;executable:false;physicsVerified:false}>;
  relations:Array<{kind:string;nodePath:string;objectUuid:string;label:string;distance:number;physicsVerified:false}>;
  [key:string]:unknown;
}
export interface NativeSceneObserver {
  parts(options:{nodePath:string;objectUuid:string;proposedMass?:number}):{partCount:number;truncated:boolean;executable:false;physicsVerified:false;carryPreview:{eligible:boolean;reason:string|null};parts:Array<{id:number;triangles:number;min:Vec3;max:Vec3;jointCandidates:unknown[]}>};
  semantics(options?:{query?:string;offset?:number;limit?:number;visibleOnly?:boolean;nodePath?:string;objectUuid?:string}):{items:NativeSemanticItem[];nextOffset:number|null;totalMatches:number;scannedNodes:number;truncated:boolean;missingBounds:number};
  reviewSemantic(options:{nodePath:string;objectUuid:string;label?:string;category?:string;reset?:boolean}):boolean;
  captureViews(target:NativeObjectReference):{status:'views-captured';nodePath:string;objectUuid:string;frames:ReturnType<NativeSceneObserver['capture']>[]};
  inspect(options?:{nodePath?:string;objectUuid?:string;offset?:number;limit?:number;includeMaterials?:boolean;includeLights?:boolean;visibility?:boolean;view?:NativeObserverView}):{status:'inspected';node:NativeObservedObject;children:NativeObservedObject[];[key:string]:unknown};
  search(options:{query?:string;objectType?:string;material?:string;visibleOnly?:boolean;includeInternal?:boolean;offset?:number;limit?:number}):{status:'searched';items:NativeObservedObject[];nextOffset:number|null;[key:string]:unknown};
  inspectBatch(options:{nodePaths:string[];objectUuids?:string[];includeMaterials?:boolean;includeLights?:boolean;visibility?:boolean}):{status:'batch-inspected';results:Array<{nodePath:string;status:'inspected'|'error';code?:string;[key:string]:unknown}>;[key:string]:unknown};
  suggestViews(options:{nodePath:string;objectUuid?:string;candidateLimit?:number;fov?:number;padding?:number;grid?:number;directions?:Vec3[]}):{status:'views-suggested';nodePath:string;objectUuid:string;best:{view:NativeObserverView;[key:string]:unknown}|null;[key:string]:unknown};
  capture(options?:{maxWidth?:number;maxHeight?:number;view?:NativeObserverView;isolateNodePath?:string;isolateObjectUuid?:string}):{status:'captured';width:number;height:number;mime:'image/jpeg';imageBase64:string;[key:string]:unknown};
}
export declare function createSceneObserver(native:{scene:any;camera?:any;renderer?:any},options?:{renderCurrent?:()=>void}):NativeSceneObserver;
export declare function listProjectLibraries(): Array<{specifier:string;version:string;hash:string}>;

/** Discover immutable creative resource cards; this performs no execution or world mutation. */
export interface CreativeResource {
  id:string; kind:'asset'|'generator'|'effect'|'recipe'; label:string; version?:string;
  description?:string; tags?:string[]; source:{kind?:string; url?:string; license?:string; [key:string]:unknown};
  [key:string]:unknown;
}
export declare function searchCreativeResources(options?:{
  query?:string; kind?:CreativeResource['kind']; id?:string; limit?:number;
}):CreativeResource[];
/** Build a trusted, catalogued parametric generator into a portable GLB input. */
export declare function buildCreativeAsset(id:string,parameters?:Record<string,unknown>,options?:CreativeMaterialOptions & {materialId?:string}):Promise<GLBInput>;
/** Load an exact licensed catalog resource. Supplying readBytes enables offline hosts. */
export declare function loadCreativeAsset(id:string,options?:{baseUrl?:string;readBytes?:(resource:{url:string;bytes:number;sha256:string},signal?:AbortSignal)=>Promise<Uint8Array>|Uint8Array;signal?:AbortSignal}):Promise<GLBInput>;
export interface CreativeMaterialOptions {baseUrl?:string;readBytes?:(resource:{url:string;bytes:number;sha256:string},signal?:AbortSignal)=>Promise<Uint8Array>|Uint8Array;signal?:AbortSignal;surfaceMeters?:[number,number]}
export declare function loadCreativeMaterial(id:string,options?:CreativeMaterialOptions):Promise<import('three').MeshStandardMaterial>;
