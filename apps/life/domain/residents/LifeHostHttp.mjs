// Local transport for Life, not the general MCP owner route.
import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {once} from 'node:events';
import * as z from 'zod/v4';
import {residentIds} from '../../district.js';
import {withResidentShiftHost} from './ShiftHost.mjs';

const error=code=>Object.assign(new Error(code),{code});
const scheduleShape=z.strictObject({id:z.uuid(),epoch:z.uuid(),expectedRevision:z.int().nonnegative(),
  residentId:z.enum(residentIds),activity:z.enum(['shift','break','meeting']),dueMinute:z.int().nonnegative()});
const same=(a,b)=>typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const loopbackOrigin=value=>{
  const u=new URL(value);
  if(u.origin!==value||u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname))throw error('LIFE_HTTP_ORIGIN');
  return u.origin;
};
async function json(req){
  if(req.headers['content-type']!=='application/json')throw error('LIFE_HTTP_JSON');
  const chunks=[];let bytes=0;
  for await(const data of req){bytes+=data.length;if(bytes>4096)throw error('LIFE_HTTP_BODY_LIMIT');chunks.push(data);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw error('LIFE_HTTP_JSON');}
}

export async function startLifeHttpHost({directory,worldId='town',ownerId='owner',origin,port=39016,tokens,autonomy,screenReader,pollMs=1000}){
  origin=loopbackOrigin(origin);
  const roles=['operator','player',...residentIds];
  if(!Number.isInteger(port)||port<0||port>65535||!tokens||roles.some(role=>typeof tokens[role]!=='string'||!/^[-_A-Za-z0-9]{32,128}$/u.test(tokens[role]))||
      new Set(roles.map(role=>tokens[role])).size!==roles.length)throw error('LIFE_HTTP_CONFIG');
  const principal={},playerPrincipal={},grants=new Map(residentIds.map(id=>[{},id]));
  const bindings=new Map([['operator',principal],['player',playerPrincipal],...[...grants].map(([p,id])=>[id,p])]);
  const keys=roles.map(role=>[role,'Bearer '+tokens[role]]);
  let resolveReady,rejectReady,stop;
  const ready=new Promise((r,j)=>{resolveReady=r;rejectReady=j;});
  const stopped=new Promise(r=>{stop=r;});
  const running=withResidentShiftHost({directory,worldId,ownerId,principal,playerPrincipal,grants,pollMs,autonomy,screenReader},async host=>{
    const server=createServer(async(req,res)=>{
      res.setHeader('Cache-Control','no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Vary','Origin');
      const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
      if(req.headers.origin!==origin||req.headers.host!=='127.0.0.1:'+server.address()?.port){reply(403,{error:'LIFE_HTTP_ORIGIN'});return;}
      res.setHeader('Access-Control-Allow-Origin',origin);
      if(req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'});res.end();return;
      }
      const role=keys.find(([,key])=>same(req.headers.authorization,key))?.[0];
      if(!role){reply(401,{error:'LIFE_HTTP_AUTH'});return;}
      const caller=bindings.get(role);
      try{
        if(req.method==='GET'&&req.url==='/life/state'){reply(200,{role,...host.observe(caller)});return;}
        if(req.method==='POST'&&req.url==='/life/industry'&&role==='operator'){
          reply(200,await host.industry(caller,await json(req)));return;
        }
        if(req.method==='POST'&&req.url==='/life/pause'&&role==='operator'){
          reply(200,await host.pause(caller,z.strictObject({epoch:z.uuid(),paused:z.boolean()}).parse(await json(req))));return;
        }
        if(req.method==='POST'&&req.url==='/life/schedule'&&role==='operator'){
          const value=await host.schedule(caller,scheduleShape.parse(await json(req)));reply(200,value);return;
        }
        if(req.method==='POST'&&req.url==='/life/walk'&&role==='player'){
          const value=await host.walk(caller,await json(req));reply(200,value);return;
        }
        if(req.method==='POST'&&role==='player'&&['/life/clear','/life/restock','/life/serve'].includes(req.url)){
          const action=req.url==='/life/serve'?host.serve:req.url==='/life/clear'?host.clearCup:host.restock;
          reply(200,await action(caller,await json(req)));return;
        }
        if(req.method==='POST'&&req.url==='/life/coffee'&&role==='player'){
          const value=await host.coffee(caller,await json(req));reply(200,value);return;
        }
        if(req.method==='POST'&&role==='player'&&(req.url==='/life/buy-lamp'||req.url==='/life/place-lamp')){
          const value=await (req.url==='/life/buy-lamp'?host.buyLamp:host.placeLamp)(caller,await json(req));reply(200,value);return;
        }
        reply(403,{error:'LIFE_HTTP_FORBIDDEN'});
      }catch(e){reply(400,{error:typeof e.code==='string'?e.code:'LIFE_HTTP_REJECTED'});}
    });
    server.requestTimeout=10000;server.headersTimeout=5000;
    server.listen(port,'127.0.0.1');await once(server,'listening');
    resolveReady({port:server.address().port,close:async()=>{stop();await running;}});
    await stopped;
    await new Promise(r=>server.close(r));
  });
  running.catch(rejectReady);
  return ready;
}
