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
    server.registerTool('home_computer_run',{description:'Run bounded Python or Node entrypoints in your private persistent computer. Files can remain in your workspace after shutdown. Only export named text files; do not publish private data.',inputSchema:fields},async args=>{
      if(!permitted(role))return denied();
      try{
        const input=fields.parse(args);
        const value=await provider.runProject(owner,{project:{version:1,files:input.files},run:input.run,export:input.export});
        if(!permitted(role)){await provider.close(owner).catch(()=>{});return denied();}
        return response(value);
      }catch{return denied();}
    });
    server.registerTool('home_computer_close',{description:'Close your private execution session now; persistent files remain saved.',inputSchema:z.object({}).strict()},async()=>{
      if(!permitted(role))return denied();
      try{await provider.close(owner);return permitted(role)?response({status:'closed'}):denied();}
      catch{return denied();}
    });
  };
}
