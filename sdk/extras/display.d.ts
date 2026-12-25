import type { Mesh, Texture } from 'three';
import type { WorkspaceSession } from './workspace.js';
export type Pixel = {x:number;y:number};
export interface ScreenLease {
  texture:Texture; width?:number; height?:number;
  refresh?(signal:AbortSignal):void|Promise<void>;
  click?(pixel:Pixel,signal:AbortSignal):void|Promise<void>;
  dispose():void;
}
export interface ScreenSource { open(signal:AbortSignal):ScreenLease|Promise<ScreenLease>; }
/** The new source is already active; the previous lease threw during disposal. */
export class DisplayCleanupError extends Error {
  readonly code:'DISPLAY_PREVIOUS_SOURCE_CLEANUP_FAILED';
  readonly committed:true;
  constructor(cause:unknown);
}
export interface Display {
  connect(source:ScreenSource):Promise<void>; refresh():Promise<void>;
  click(uv:Pixel):Promise<boolean>; setVisible(visible:boolean):void; dispose():void;
}
export function screenPoint(uv:Pixel,width:number,height:number):Pixel;
export function elementSource(kind:'image',element:HTMLImageElement):ScreenSource;
export function elementSource(kind:'canvas',element:HTMLCanvasElement):ScreenSource;
export function elementSource(kind:'video',element:HTMLVideoElement):ScreenSource;
export function textureSource(texture:Texture):ScreenSource;
export function createDisplay(mesh:Mesh):Display;
export function browserSource(session:Pick<WorkspaceSession,'width'|'height'|'capture'>&Partial<Pick<WorkspaceSession,'click'>>):ScreenSource;
export const displayPlugin:{
  manifest:{id:string;version:string;apiVersion:1;requires:{core:string};provides:string[]};
  install(world:unknown,setup:(mount:(mesh:Mesh)=>Display)=>void,scope:{defer(fn:()=>void):void}):void;
};
export const displayStateCodec:{id:string;version:1;parse(state:unknown):{visible:boolean}};
