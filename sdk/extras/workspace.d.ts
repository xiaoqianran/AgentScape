export interface WorkspaceOptions {width?:number;height?:number;input?:boolean;signal?:AbortSignal}
export interface WorkspaceSession {
  readonly width:number;readonly height:number;
  capture(signal?:AbortSignal):Promise<Blob>;
  click(pixel:{x:number;y:number},signal?:AbortSignal):Promise<void>;
  close():Promise<void>;
}
export interface WorkspaceProvider {
  open(options:Required<Omit<WorkspaceOptions,'signal'>>&{signal?:AbortSignal}):Promise<Pick<WorkspaceSession,'capture'|'click'|'close'>>;
}
export function openWorkspace(provider:WorkspaceProvider,options?:WorkspaceOptions):Promise<WorkspaceSession>;
