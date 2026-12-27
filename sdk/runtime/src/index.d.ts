export type Vec3 = [number, number, number];
// Per captured snapshot, write-free, synchronous, conservatively returns point indices.
export type CenterIndexFactory = (centers:ReadonlyArray<Readonly<Vec3>>)=>null | ((
  origin:Readonly<Vec3>, paddedRadius:number
)=>readonly number[] | null);
// Detached data; editing a returned record in JavaScript never changes a capture.
export interface BoundsRecord { readonly id:string; readonly min:Readonly<Vec3>; readonly max:Readonly<Vec3>; readonly center:Readonly<Vec3>; readonly size:Readonly<Vec3> }
export interface CenterQuery {
  getBounds(id:string):BoundsRecord|null;
  within(origin:Readonly<Vec3>,radius:number,options?:{ excludeId?:string; rounded?:boolean }):Array<{id:string;bounds:BoundsRecord;distance:number}>;
}
export type Quat = [number, number, number, number];
export interface ProviderProfile { identity:string; capabilities:string[] }
export interface PhysicsProvider {
  profile():ProviderProfile & { solverEnabled:boolean };
}
export interface NavigationProvider { profile():ProviderProfile }
// An inspection view is not an installable adapter. Its private implementation
// owns the kernel lifecycle; the Runtime root does not expose solver/vendor ABIs.
declare const installedAdapter:unique symbol;
export interface RuntimePhysicsAdapter extends PhysicsProvider { readonly [installedAdapter]:'physics' }
export interface RuntimeNavigationAdapter extends NavigationProvider { readonly [installedAdapter]:'navigation' }
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key:string]:JsonValue };
export interface SceneExtensionCodec {
  id:string;
  version:number;
  parse(state:unknown):unknown;
  migrate?:Record<number,(state:unknown)=>unknown>;
}
export interface SceneExtensionEnvelope {
  version:number;
  required:boolean;
  state:JsonValue;
  [key:string]:JsonValue;
}
export interface WorldSnapshot {
  schema:'agentscape.scene'; schemaVersion:1|2|3;
  extensions?:Record<string,SceneExtensionEnvelope>;
  objects:Array<{ id:string; assetId:string; interactionPoints?:Array<{id:string;position:Vec3;forward:Vec3}>; transform:{ position:Vec3; quaternion:Quat; scale:Vec3 } }>;
}
export interface HeadlessWorld {
  readonly ready:boolean;
  readonly revision:number;
  readonly physics:PhysicsProvider;
  readonly queries:{getObjectInfo(id:string):{id:string;asset:string;type:string;position:Vec3;rotation:Vec3;scale:number;actions:string[]}};
  readonly spatial?:{ captureCenterQuery(options?:{indexed?:boolean}):CenterQuery };
  readonly navigation:null | NavigationProvider & {
    findPath(start:Vec3, end:Vec3):Promise<{ reachable:boolean; path:Vec3[]; reason?:string }>;
  };
  readonly commands:{
    spawn(assetId:string, options?:{ id?:string; position?:Vec3; quaternion?:Quat; scale?:number; signal?:AbortSignal }):Promise<string | {status:string; assetId:string}>;
    transform(id:string, pose:{position?:Vec3; quaternion?:Quat; scale?:number}):{status:string; id:string};
  };
  readonly history?:{ undo():Promise<unknown>; redo():Promise<unknown> };
  readonly simulation:{ readonly tick:number; step():{ tick:number; time:number; dt:number; skipped?:boolean } };
  init():Promise<this>;
  mutate<T>(label:string, change:()=>T|Promise<T>):Promise<T>;
  snapshot():WorldSnapshot;
  restore(snapshot:WorldSnapshot):Promise<unknown>;
  dispose():void;
}
/** The stable preview surface. Custom factories must return full WorldRuntime-compatible providers. */
export declare function createHeadlessWorld(options?:{
  extensionCodecs?:SceneExtensionCodec[];
  centerIndexFactory?: CenterIndexFactory;
  physicsFactory?:()=>RuntimePhysicsAdapter;
  navigationBackendFactory?:()=>RuntimeNavigationAdapter;
  assetModule?:{ registry:object; loader:object; catalog:object; compiledStore:object; getManifest:Function; hasAsset:Function; assertCompatibleManifest:Function; instantiate:Function };
  environmentFactory?:(host:{scene:object; renderer:object|null})=>{root:object; colliders:unknown[]; dispose?():void} | Promise<{root:object; colliders:unknown[]; dispose?():void}>;
}):HeadlessWorld;

/** Cooperating users share the turn order of this world, not a global simulation transaction. */
export interface WorldScheduler {
  observe(options?:{signal?:AbortSignal}):Promise<{revision:number; tick:number; snapshot:WorldSnapshot}>;
  step(options?:{signal?:AbortSignal}):Promise<ReturnType<HeadlessWorld['simulation']['step']>>;
  mutate<T>(label:string, change:()=>T|Promise<T>, options:{expectedRevision:number; signal?:AbortSignal}):Promise<T>;
}
export declare function getWorldScheduler(world:HeadlessWorld):WorldScheduler;
