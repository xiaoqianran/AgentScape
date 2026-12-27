// Opt-in trusted actor MCP extension. No host, account, path or cloud credentials
// are taken from tool arguments.
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod/v4';

const filename=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/);
const fields=z.object({
  files:z.record(filename,z.string().max(65536)).refine(files=>Object.keys(files).length<=8).default({}),
  run:z.array(filename).min(1).max(8),
  export:z.array(filename).max(8).default([]),
}).strict();
const response=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
const denied=()=>({...response({code:'HOME_COMPUTER_UNAVAILABLE'}),isError:true});

export function createHomeComputerTools({provider,roles,allow}){
  if(typeof provider?.runProject!=='function'||typeof provider?.close!=='function'||
     typeof roles?.active!=='function'||typeof allow!=='function')throw TypeError('Invalid computer tool registration');
  const sessions=new WeakMap();
  const permitted=role=>roles.active(role)&&allow(role)===true;
  return function register(server,role){
    if(!permitted(role))return;
    if(!sessions.has(role)){
      // world IDs may repeat across accounts; namespace by authenticated owner.
      const world=createHash('sha256').update(JSON.stringify([role.owner,role.worldId])).digest('hex');
      sessions.set(role,Object.freeze({world,actor:role.actorId,session:randomUUID()}));
    }
    const owner=sessions.get(role);
    const desktop=z.object({
      profile:z.enum(['linux-desktop','windows-desktop']),
      op:z.discriminatedUnion('action',[
        z.object({action:z.literal('frame')}).strict(),
        z.object({action:z.literal('click'),x:z.number().int().min(0).max(959),y:z.number().int().min(0).max(539)}).strict(),
        z.object({action:z.literal('type'),text:z.string().min(1).max(512).regex(/^[^\x00-\x1f]+$/)}).strict(),
        z.object({action:z.literal('key'),key:z.enum(['save','selectAll','enter','tab','backspace'])}).strict(),
      ])
    }).strict();
    async function compute({target,input,mode='auto'}){
      if(!permitted(role))return denied();
      try{
        let value;
        if(target==='project'){
          const {files,run,export:outputs}=fields.parse(input);
          value=await provider.runProject(owner,{project:{version:1,files},run,export:outputs});
        }else if(target==='desktop'){
          const {profile,op}=desktop.parse(input);
          value=await provider.desktop(owner,profile,op);
        }else{
          const result=await provider.execute(owner,{target,input,mode});
          return permitted(role)?response({untrusted:result}):denied();
        }
        if(!permitted(role)){await provider.close(owner).catch(()=>{});return denied();}
        return target==='desktop'&&input.op.action==='frame'
          ?{content:[{type:'image',mimeType:'image/png',data:value.png}]}:response(value);
      }catch{return denied();}
    }
    if(provider.targets){
      const modes=new Map([['project','sandbox'],['desktop','sandbox'],...provider.targets.map(t=>[t.target,t.mode])]);
      const schema=z.object({
        mode:z.enum(['auto','sandbox','function','app']).default('auto'),
        target:z.enum([...modes.keys()]),input:z.json()
      }).strict();
      server.registerTool('home_compute',{
        description:'Auto selects a registered target. project uses home_computer_run input, desktop uses home_computer_desktop input. Other targets take JSON. '+[...modes].map(([k,v])=>k+' ('+v+')').join(', '),
        inputSchema:schema
      },args=>{
        const parsed=schema.safeParse(args);
        if(!parsed.success)return denied();
        const {mode,target}=parsed.data;
        return mode==='auto'||mode===modes.get(target)?compute(parsed.data):denied();
      });
    }
    server.registerTool('home_computer_run',{description:'Run bounded Python or Node in your private persistent computer. Export named text files only.',inputSchema:fields},
      input=>compute({target:'project',input}));
    if(typeof provider.desktop==='function')
      server.registerTool('home_computer_desktop',{description:'Read a private 960x540 frame before input. Verify saves visually. Close before switching profiles.',inputSchema:desktop},
        input=>compute({target:'desktop',input}));
    server.registerTool('home_computer_close',{description:'Close your private execution session now; persistent files remain saved.',inputSchema:z.object({}).strict()},async()=>{
      if(!permitted(role))return denied();
      try{await provider.close(owner);return permitted(role)?response({status:'closed'}):denied();}
      catch{return denied();}
    });
  };
}
