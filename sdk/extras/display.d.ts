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
  connect(source:ScreenSource):Promise<void>; disconnect():void; refresh():Promise<void>;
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

export interface DisplayDeviceState {visible:boolean;sourceId:string|null;textureReady:boolean}
/** Trusted, passive source selection. No input/workspace authority is exposed. */
export interface DisplayDeviceOptions {
  sources:ReadonlyMap<string,ScreenSource>;
  authorize(sourceId:string):boolean;
  isCurrent?():boolean;
  initial?:{visible:boolean};
}
export interface DisplayDevice {
  read():DisplayDeviceState;
  setPower(on:boolean):DisplayDeviceState;
  switchSource(id:string):Promise<DisplayDeviceState>;
  refresh():Promise<DisplayDeviceState>;
  clear():DisplayDeviceState;
  revoke(id:string):DisplayDeviceState;
  dispose():void;
}
export function createDisplayDevice(mesh:Mesh,options:DisplayDeviceOptions):DisplayDevice;
export interface PoweredDisplayControl {
  read():DisplayDeviceState;
  setPower(on:boolean):Promise<DisplayDeviceState>;
  switchSource(id:string):Promise<DisplayDeviceState>;
  refresh():Promise<DisplayDeviceState>;
  clear():DisplayDeviceState;
  revoke(id:string):DisplayDeviceState;
}
export interface PoweredDisplayPluginOptions {
  devices:Array<DisplayDeviceOptions&{id:string;mesh:Mesh}>;
  controls:Map<string,PoweredDisplayControl>;
}
export const poweredDisplayPlugin:{
  manifest:{id:string;version:string;apiVersion:1;requires:{core:string};provides:string[]};
  install(world:unknown,options:PoweredDisplayPluginOptions,scope:{signal:AbortSignal;defer(fn:()=>void):void}):void;
};
