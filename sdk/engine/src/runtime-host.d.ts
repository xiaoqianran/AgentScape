import type { IncomingMessage, ServerResponse } from 'node:http';

export interface RuntimeCodeProject {
  schema: 'agentscape.code-project';
  schemaVersion: 1;
  id: string;
  name: string;
  entry?: string;
  source: string;
  files?: Record<string,string>;
  resources?: Record<string,{mime:string;base64:string}>;
}
export interface RuntimeWorld {
  slug: string;
  id: string;
  name: string;
  description: string;
  manifest: string;
  entry: string|null;
  projectFile: string|null;
  resourcesFile: string|null;
  previewFile: string|null;
  thumbnailUrl: string;
  previewUrl: string|null;
  projectUrl: string;
  studioUrl: string;
  kind: 'source'|'portable';
  local?: boolean;
}
export interface WorldRegistry {
  readonly rootIdentity: string|null;
  list(): RuntimeWorld[];
  build(world: RuntimeWorld): Promise<RuntimeCodeProject>;
}
export function buildCodeProject(options:{
  entry:string;id:string;name?:string;resources?:RuntimeCodeProject['resources'];files?:Record<string,string>|null;
}): Promise<RuntimeCodeProject>;
export function createWorldRegistry(options:{
  directory:string;local?:boolean;baseWorlds?:RuntimeWorld[];onInvalid?:(error:Error)=>void;
}): WorldRegistry;
export function createWorldRuntimeHandler(options:{
  registry:WorldRegistry;logError?:(error:Error)=>void;fallthrough?:(world:RuntimeWorld)=>boolean;
}): (request:IncomingMessage,response:ServerResponse)=>Promise<boolean>;

export function runWorldRuntimeCli(command:'list'|'open'|'run',args:string[]):Promise<void|{slug:string;url:string}>;
