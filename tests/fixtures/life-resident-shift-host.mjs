// Test transport: opaque capabilities are assigned server-side, never decoded from a client field.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
const [directory,wall,poll]=process.argv.slice(2);
const principal={},player={},a={},b={},grants=new Map([[a,'life_resident_a'],[b,'life_resident_b']]);
const callers=new Map([[process.env.SHIFT_OWNER,principal],[process.env.SHIFT_A,a],[process.env.SHIFT_B,b]]);
if(process.env.SHIFT_PLAYER)callers.set(process.env.SHIFT_PLAYER,player);
try {
  await withResidentShiftHost({directory,worldId:'town',ownerId:'owner',principal,playerPrincipal:player,grants,now:()=>Number(wall),pollMs:Number(poll)},async api=>{
    let stop,crashAfterCoffee=false;
    const stopped=new Promise(r=>{stop=r;});
    const server=createServer(async(req,res)=>{
      try{
        const p=callers.get(req.headers.authorization);
        if(!p)throw Error('AUTH_REQUIRED');
        let body='';for await(const chunk of req)body+=chunk;
        let value;
        if(req.url==='/observe'&&req.method==='GET')value=api.observe(p);
        else if(req.url==='/wake'&&req.method==='POST'){await api.wake(p);value=api.observe(p);}
        else if(req.url==='/schedule'&&req.method==='POST')value=await api.schedule(p,JSON.parse(body));
        else if(req.url==='/coffee'&&req.method==='POST'){value=await api.coffee(p,JSON.parse(body));if(crashAfterCoffee)process.exit(92);}
        else if(req.url==='/walk'&&req.method==='POST')value=await api.walk(p,JSON.parse(body));
        else throw Error('BAD_ROUTE');
        res.end(JSON.stringify(value));
      }catch(err){res.writeHead(400);res.end(JSON.stringify({error:err.code||err.message}));}
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    process.on('message',msg=>{
      if(msg==='stop')stop();
      if(msg==='crash-after-coffee')crashAfterCoffee=true;
      if(msg==='crash-when-coffee-started'){
        const watch=()=>{if(api.observe(player).playerRequests.some(r=>r.activity==='coffee'&&r.status==='started'))process.exit(91);setImmediate(watch);};watch();
      }
      if(msg==='crash-when-started'){
        const watch=()=>{if(api.observe(principal).receipts.some(r=>r.status==='started'))process.exit(91);setImmediate(watch);};
        watch();
      }
    });
    process.once('disconnect',stop);
    process.send({port:server.address().port});
    await stopped;await new Promise(r=>server.close(r));
  });
}catch(err){process.send?.({error:err.code||err.message});process.exitCode=1;}
finally{if(process.connected)process.disconnect();}
