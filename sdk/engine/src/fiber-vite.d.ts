export declare function agentScapeFiber(options?:{projectRoots?:string[];sourceHints?:boolean;discoveryModule?:string}):{
  name:string;
  enforce:'pre';
  configResolved(config:{root:string}):void;
  resolveId(source:string,importer?:string,options?:{ssr?:boolean}):string|null;
  load(id:string):string|null;
};
