// Bind in trusted application code, not from model arguments. Never expose host.dispatch.
const actions=['open','list','read','write','delete','preview','frame','close'];
const description='Use your own isolated workspace. Open it first. Write, read or delete relative text files; preview a static HTML fragment with optional local CSS. Frame returns a PNG of the last successful preview. Never use shell, network, JavaScript, credentials, another actor or host paths.';
const inputSchema={type:'object',additionalProperties:false,required:['action'],properties:{
  action:{type:'string',enum:actions},path:{type:'string',maxLength:96},stylePath:{type:'string',maxLength:96},
  content:{type:'string',maxLength:16384,description:'UTF-8 text, maximum 16 KiB. A write replaces the complete file.'},
}};
export function bindAgentCreativeTool(host,{actorId,principal}) {
  if(typeof host?.dispatch!=='function'||typeof actorId!=='string'||!principal||typeof principal!=='object')
    throw new TypeError('Invalid creative tool registration');
  return Object.freeze({definition:{name:'private_workspace',description,inputSchema:structuredClone(inputSchema)},async execute(input,{signal}={}){
    if(!input || typeof input!=='object' || !Object.hasOwn(input,'action') || !actions.includes(input.action)
        || Object.keys(input).some(k=>!Object.hasOwn(inputSchema.properties,k)))
      throw Object.assign(new Error('ARTIFACT_BAD_COMMAND'),{code:'ARTIFACT_BAD_COMMAND'});
    const {action,...args}=input;
    const command=action==='open'||action==='close'?action:'artifact.'+action;
    const result=await host.dispatch(principal,{...args,actorId,action:command},{signal});
    if(action!=='frame')return result;
    return {type:'image',mimeType:result.type,data:Buffer.from(await result.arrayBuffer()).toString('base64')};
  }});
}
