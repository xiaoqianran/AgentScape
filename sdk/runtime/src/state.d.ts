import type { Vec3, Quat } from './index.js';
export type Transform = { position:Vec3; quaternion:Quat; scale:Vec3 };
export interface EntityState {
  id:string; assetId:string; active:boolean; transform:Transform; state:Record<string,unknown>;
}
export interface ViewPlugin {
  sync(delta:{upsert:EntityState[];removed:string[]}):void;
  render(timestamp?:number):void;
  dispose?():void;
}
export interface StateSnapshot {world:EntityState[];clock:unknown;schema:string;schemaVersion:number}
export class WorldState {
  constructor(options?:{step?:(world:WorldState,dt:number,clock:{tick:number;time:number})=>void|boolean});
  readonly simulation:{readonly tick:number;step():void;snapshot():StateSnapshot;restore(s:StateSnapshot):Promise<StateSnapshot>};
  readonly store:{get(id:string):EntityState;has(id:string):boolean;delete(id:string):boolean;invalidate(id:string):void};
  attachView(plugin:ViewPlugin):{render(timestamp?:number):void;dispose():void};
  applyObjectTransform(id:string,patch:Partial<Transform>):void;
  snapshot():EntityState[];
  restore(rows:EntityState[]):void;
  dispose():void;
}
