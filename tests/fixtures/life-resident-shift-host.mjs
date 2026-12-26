// Test transport: opaque capabilities are assigned server-side, never decoded from a client field.
import {createServer} from 'node:http';
import {once} from 'node:events';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
const [directory,wall,poll]=process.argv.slice(2);
const principal={},player={},a={},b={},grants=new Map([[a,'life_resident_a'],[b,'life_resident_b']]);
const callers=new Map([[process.env.SHIFT_OWNER,principal],[process.env.SHIFT_A,a],[process.env.SHIFT_B,b]]);
if(process.env.SHIFT_PLAYER)callers.set(process.env.SHIFT_PLAYER,player);
try {
  await withResidentShiftHost({directory,worldId:'town',ownerId:'owner',principal,playerPrincipal:player,grants,now:()=>Number(wall),pollMs:Number(poll)},async api=>{
    let stop,crashAfterCoffee=false,crashAfterShop='';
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
        else if(req.method==='POST'&&['/buy-lamp','/place-lamp'].includes(req.url)){
          value=await (req.url==='/buy-lamp'?api.buyLamp:api.placeLamp)(p,JSON.parse(body));
          if(crashAfterShop===req.url)process.exit(92);
        }
        else throw Error('BAD_ROUTE');
        res.end(JSON.stringify(value));
      }catch(err){res.writeHead(400);res.end(JSON.stringify({error:err.code||err.message}));}
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    process.on('message',msg=>{
      if(msg==='stop')stop();
      if(msg==='crash-after-coffee')crashAfterCoffee=true;
      if(msg==='crash-after-buy'||msg==='crash-after-place'){crashAfterShop=msg==='crash-after-buy'?'/buy-lamp':'/place-lamp';process.send({armed:msg});}
      if(msg==='crash-before-coffee-rename'||msg==='crash-before-place-rename'){
        // Test process only: intercept the existing atomic rename, AFTER its
        // candidate was fsynced. No hook or injected filesystem in production.
        const rename=fs.promises.rename;
        fs.promises.rename=async(from,to)=>{
          if(String(to).includes('life-resident-shifts-')){
            const candidate=JSON.parse(await fs.promises.readFile(from,'utf8'));
            const activity=msg==='crash-before-coffee-rename'?'coffee':'place-lamp';
            const row=candidate.playerRequests?.find(r=>r.activity===activity&&r.status==='verified');
            if(row){
              const snapshot=candidate.bundle.snapshot;
              const wallet=snapshot.extensions?.['agentscape.life.economy']?.state?.state;
              const supported=snapshot.relations?.some(r=>r.subject===row.objectId&&r.predicate==='ON'&&r.object===(activity==='coffee'?'cafe_guest_table':'home_desk'));
              const valid=activity==='coffee'?wallet?.balance===12&&wallet.receipts.length===1&&row.wage?.amount===12:
                wallet?.balance===4&&wallet.receipts.length===2&&wallet.receipts.some(r=>r.kind==='purchase'&&r.entityId==='shop_lamp'&&r.amount===8);
              process.exit(valid&&supported?93:94);
            }
          }
          return rename(from,to);
        };
        syncBuiltinESMExports();
        if(msg==='crash-before-place-rename')process.send({armed:msg});
      }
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
