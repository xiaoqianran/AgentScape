export interface WorkspaceOptions {width?:number;height?:number;input?:boolean;signal?:AbortSignal}
export interface WorkspaceSession {
  readonly width:number;readonly height:number;
  capture(signal?:AbortSignal):Promise<Blob>;
  click(pixel:{x:number;y:number},signal?:AbortSignal):Promise<void>;
  text?(value:string,signal?:AbortSignal):Promise<void>;
  press?(key:string,signal?:AbortSignal):Promise<void>;
  close():Promise<void>;
}
export interface WorkspaceProvider {
  open(options:Required<Omit<WorkspaceOptions,'signal'>>&{signal?:AbortSignal}):Promise<Pick<WorkspaceSession,'capture'|'click'|'close'|'text'|'press'>>;
}
export function openWorkspace(provider:WorkspaceProvider,options?:WorkspaceOptions):Promise<WorkspaceSession>;

export function validWorkspaceText(value:unknown):boolean;
export function validWorkspaceKey(value:unknown):boolean;
export interface WorkspaceInputLease {
  readonly actor:'agent'|'user';
  click(pixel:{x:number;y:number},signal?:AbortSignal):Promise<void>;
  text(value:string,signal?:AbortSignal):Promise<void>;
  press(key:string,signal?:AbortSignal):Promise<void>;
  release():void;
}
export function createWorkspaceControl(session:WorkspaceSession):Pick<WorkspaceSession,'width'|'height'|'capture'|'close'>&{
  take(actor:WorkspaceInputLease['actor'],options?:{ttlMs?:number;signal?:AbortSignal}):WorkspaceInputLease;
};
