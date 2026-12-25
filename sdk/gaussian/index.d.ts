import type { Object3D, Camera } from 'three';
export interface SpatialLod {
  focus?: [number, number, number]; cellSize?: number; nearDistance?: number;
  farStride?: number; maxCells?: number; dynamic?: boolean; maxResidentSplats?: number;
  updateDistance?: number;
}
export type GaussianSource =
  | {format:'spz'; data:Uint8Array | ArrayBuffer; url?:string; spatialLod?:SpatialLod}
  | {format?:'spz'; url:string; spatialLod?:SpatialLod}
  | {format:'gaussian-pages'; url:string; maxResidentSplats:number; [option:string]:unknown};
export interface GaussianVisual {
  readonly object:Object3D; readonly format:'spz'|'gaussian-pages';
  readonly splatCount:number; readonly sourceSplatCount:number; readonly sampled:boolean;
  readonly payloadBytes:number; readonly lod?:object;
  update?(camera:Camera):object; retryFailed?():void; dispose():void;
}
export declare const DEFAULT_RUNTIME_SPLAT_BUDGET:number;
export declare function loadGaussianSplatVisual(options:{
  source:GaussianSource; renderer?:object; signal?:AbortSignal;
  maxSplats?:number; spatialLod?:SpatialLod;
}):Promise<GaussianVisual>;
export interface GaussianData {
  position:Float32Array; color:Float32Array; covariance:Float32Array;
  extra?:{sh1?:Uint32Array; sh2?:Uint32Array; sh3?:Uint32Array};
}
export declare function budgetGaussianData(data:GaussianData,maxSplats?:number):{
  data:GaussianData; sourceSplatCount:number; splatCount:number; sampled:boolean;
};
