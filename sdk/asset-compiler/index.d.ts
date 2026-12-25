export function compileVisualAsset(options:{bytes:Uint8Array;assetId:string;label?:string;signal?:AbortSignal}):Promise<{
 manifest:{id:string;type:'visual';label:string;capabilityLevel:'visual';actions:unknown[]};
 quality:{status:'ready'|'provisional';hard:unknown[];advisory:unknown[]};
 resources:Record<string,unknown>;optimizedBytes:Uint8Array
}>;
