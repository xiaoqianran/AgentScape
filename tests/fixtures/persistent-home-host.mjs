// Test transport only. Authenticated identities are bound here, outside the world host.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {withPersistentHome} from '../../apps/mcp-server/PersistentHome.mjs';

const [directory,ownerId,delay]=process.argv.slice(2),principal={},other={};
try{
  await withPersistentHome({directory,worldId:'workshop',ownerId,principal,wakeDelayMs:Number(delay)},async api=>{
    let stop;
    const stopped=new Promise(resolve=>{stop=resolve;});
    const http=createServer(async(req,res)=>{
      try{
        const key=req.headers.authorization;
        if(key!==process.env.OWNER_KEY && key!==process.env.OTHER_KEY)throw new Error('AUTH_REQUIRED');
        const caller=key===process.env.OWNER_KEY?principal:other;
        const url=new URL(req.url,'http://localhost'),op=url.pathname.slice(1);
        const input=Object.fromEntries(url.searchParams);
        if(op==='submit')input.expectedVersion=Number(input.expectedVersion);
        const out=op==='view'?api.observe(caller):op==='receipt'?api.receipt(caller,input.id):
          op==='submit'&&req.method==='POST'?await api.submit(caller,input):null;
        res.end(JSON.stringify(out));
      }catch(e){res.writeHead(400);res.end(JSON.stringify({error:e.code||e.message}));}
    });
    http.listen(0,'127.0.0.1');await once(http,'listening');
    process.on('message',m=>{if(m==='stop')stop();});
    process.once('disconnect',stop);
    process.send({port:http.address().port});
    await stopped;await new Promise(resolve=>http.close(resolve));
  });
}catch(e){process.send?.({error:e.code||e.message});process.exitCode=1;}
finally{if(process.connected)process.disconnect();}
