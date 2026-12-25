// Trusted local operator console, not an HTTP endpoint or identity provider.
import {createInterface} from 'node:readline/promises';
import {randomUUID} from 'node:crypto';
import {withPersistentHome} from '../PersistentHome.mjs';
const directory=process.argv[2];
if(!directory)throw Error('Usage: node apps/mcp-server/examples/persistent-home.mjs <private-directory>');
const principal={};
await withPersistentHome({directory,worldId:'workshop',ownerId:'local-operator',principal},async home=>{
  const input=createInterface({input:process.stdin,output:process.stdout});
  console.log('Commands: view | open | close | receipt ID | quit');
  try{
    for await(const line of input){
      const [command,id]=line.trim().split(/\s+/);
      if(command==='quit')break;
      try{
        const view=home.observe(principal);
        if(command==='view')console.log(view);
        else if(command==='receipt')console.log(home.receipt(principal,id));
        else if(['open','close'].includes(command)){
          console.log(await home.submit(principal,{id:randomUUID(),task:command+'-cabinet',
            epoch:view.epoch,expectedVersion:view.version}));
        }else console.log('Unknown command');
      }catch(e){console.error(e.code||e.message);}
    }
  }finally{input.close();}
});
