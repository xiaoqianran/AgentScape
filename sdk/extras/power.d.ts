/** Trusted host load accounting. The bus contains no electrical circuit solver or saved grants. */
export interface PowerLoadState {
  id:string;ratedW:number;requested:boolean;armed:boolean;bound:boolean;quarantined:boolean;powered:boolean|null;deliveredW:number|null;
}
export interface PowerBusState {
  capacityW:number;fixedDt:number;supplyOn:boolean;tripped:boolean;faulted:boolean;reason:string|null;
  requestedW:number;armedW:number;deliveredW:number|null;energyJ:number;loads:PowerLoadState[];
}
export interface PowerBusSnapshot {
  schema:'agentscape.power-bus';schemaVersion:1;capacityW:number;fixedDt:number;supplyOn:boolean;
  tripped:boolean;energyMilliWattTicks:number;loads:Array<{id:string;ratedW:number;requested:boolean}>;
}
export interface PowerLoad {
  request(on:boolean):PowerLoadState;read():PowerLoadState;dispose():boolean;
}
/** A retirement callback is trusted exact proof of permanent release, not read failure. */
export interface PowerBus {
  bindLoad(options:{id:string;ratedW:number;identity:object;setPowered(on:boolean):unknown;readPowered():boolean;isRetired?():boolean}):PowerLoad;
  read():PowerBusState;setSupply(on:boolean):PowerBusState;resetBreaker():PowerBusState;
  step(dt:number):PowerBusState;quiesce():PowerBusState;snapshot():PowerBusSnapshot;dispose():void;
}
export function createPowerBus(options:{capacityW:number;fixedDt?:number;supplyOn?:boolean;snapshot?:PowerBusSnapshot}):PowerBus;
export const powerBusStateCodec:{readonly id:'agentscape.power-bus';readonly version:1;parse(value:unknown):PowerBusSnapshot};
