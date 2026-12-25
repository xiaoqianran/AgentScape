export interface SceneServerOptions {tokens:Array<{identity:string;token:string}>;port?:number;root?:string;dataRoot?:string;studioOrigins?:string[]}
export function startSceneServer(options:SceneServerOptions):Promise<{port:number;close():Promise<void>}>;
