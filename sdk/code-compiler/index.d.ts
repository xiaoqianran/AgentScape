export interface CodeProject {schema:'agentscape.code-project';schemaVersion:1;id:string;name:string;entry:string;source:string;files:Record<string,string>;resources:Record<string,{mime:string;base64:string}>}
export function buildCodeProject(options:{entry:string;id:string;name?:string;files?:Record<string,string>|null;resources?:CodeProject['resources']}):Promise<CodeProject>;
