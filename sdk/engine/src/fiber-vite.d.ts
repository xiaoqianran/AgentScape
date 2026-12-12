export declare function agentScapeFiber(options?:{projectRoots?:string[];sourceHints?:boolean}):{
  name:string;
  enforce:'pre';
  resolveId(source:string,importer?:string,options?:{ssr?:boolean}):string|null;
  load(id:string):string|null;
};
