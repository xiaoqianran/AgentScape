// Loopback-only test adapter; principal is bound by the fixture, not wire data.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {withResidentClock} from '../../apps/life/domain/residents/ResidentClock.mjs';

const [directory,ownerId,wallMs]=process.argv.slice(2);
const principal={},other={};
let now=Number(wallMs);
try{
  await withResidentClock({directory,worldId:'town',ownerId,principal,now:()=>now,pollMs:25},async api=>{
    let stop;
    const stopped=new Promise(resolve=>{stop=resolve;});
    const http=createServer(async(req,res)=>{
      res.setHeader('Content-Type','application/json');
      try{
        const key=req.headers.authorization;
        if(key!==process.env.OWNER_KEY&&key!==process.env.OTHER_KEY)throw Error('AUTH_REQUIRED');
        const caller=key===process.env.OWNER_KEY?principal:other;
        const path=new URL(req.url,'http://localhost').pathname;
        let out;
        if(path==='/observe'&&req.method==='GET')out=api.observe(caller);
        else if(path==='/schedule'&&req.method==='POST'){
          let body='';for await(const c of req)body+=c;
          out=await api.schedule(caller,JSON.parse(body));
        }else throw Error('BAD_ROUTE');
        res.end(JSON.stringify(out));
      }catch(e){res.writeHead(400);res.end(JSON.stringify({error:e.code||e.message}));}
    });
    http.listen(0,'127.0.0.1');await once(http,'listening');
    process.on('message',m=>{
      if(m==='stop')stop();
      else if(m?.clock!==undefined){now=m.clock;process.send({clock:now});}
    });
    process.once('disconnect',stop);
    process.send({port:http.address().port});
    await stopped;await new Promise(resolve=>http.close(resolve));
  });
}catch(e){process.send?.({error:e.code||e.message});process.exitCode=1;}
finally{if(process.connected)process.disconnect();}
