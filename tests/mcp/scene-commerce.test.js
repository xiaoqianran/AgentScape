import {it,expect} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';

it('reserves, restores and physically fulfils an order through authenticated MCP',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'agentscape-commerce-'));
 const tokens=['alice','bob'].map(identity=>({identity,token:randomBytes(32).toString('hex')}));
 const app=await startServer({tokens,port:0,root,dataRoot:path.join(root,'assets')});
 const clients=tokens.map(({identity})=>new Client({name:identity,version:'1'}));
 const call=async(client,name,args={})=>{
   const response=await client.callTool({name,arguments:args});
   return {error:Boolean(response.isError),...JSON.parse(response.content[0].text)};
 };
 try{
   await Promise.all(clients.map((client,i)=>client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens[i].token}}}))));
   const [alice,bob]=clients,session=await call(alice,'session_create'),base={worldSessionId:session.worldSessionId};

   const write=(request,requestId=randomUUID())=>call(alice,'scene_commerce',{...base,requestId,request});
   const read=()=>call(alice,'scene_commerce',{...base,request:{operation:'status'}});
   expect((await read()).value).toEqual({configured:false});
   expect((await call(bob,'scene_commerce',{...base,request:{operation:'status'}})).code).toBe('SESSION_NOT_FOUND');
   const stationId='cabinet_01',destinationId='table_01',itemId='milk',productId='latte';
   const setup={operation:'setup',inventory:[
     {ownerId:stationId,itemId,quantity:0,capacity:2},
     {ownerId:destinationId,itemId,quantity:2,capacity:2}
   ],recipes:[{productId,stationId,assetId:'cup',inputs:[{itemId,quantity:1}],durationTicks:0,outputOffset:[1,1,0]}]};
   expect(await write(setup)).toMatchObject({mutation:'committed',value:{configured:true}});
   const orderId='first',actorId='agent_01',objectId='cup_01';
   const action=(operation,fields={})=>write({operation,actorId,orderId,...fields});
   const create={operation:'create',orderId,customerId:'Alice',destinationId,productId};
   const key=randomUUID();
   const created=await write(create,key);
   expect(created).toMatchObject({value:{status:'pending'}});
   expect(await write(create,key)).toEqual(created);
   expect(await action('claim')).toMatchObject({value:{status:'claimed'}});
   expect(await action('claim')).toMatchObject({code:'ORDER_ALREADY_CLAIMED'});
   expect(await action('reserve')).toMatchObject({value:{status:'waiting'}});
   const transfer={operation:'transfer',from:destinationId,to:stationId,itemId,quantity:2,transferId:'delivery'};
   expect(await write(transfer)).toMatchObject({error:false});
   expect(await write(transfer)).toMatchObject({code:'TRANSFER_ALREADY_APPLIED'});
   expect(await action('reserve')).toMatchObject({value:{status:'reserved'}});
   const saved=await call(alice,'world_save',base);
   const restored=await call(alice,'world_restore',{saveId:saved.saveId,requestId:randomUUID()});
   expect(restored).toMatchObject({error:false,worldSessionId:expect.any(String)});
   base.worldSessionId=restored.worldSessionId;
   expect((await read()).value.inventory[0]).toMatchObject({reserved:1,available:1});
   expect(await action('start')).toMatchObject({value:{status:'producing'}});
   expect(await action('collect',{objectId})).toMatchObject({value:{status:'ready'}});
   expect(await action('pickup',{objectId})).toMatchObject({code:'PRODUCT_NOT_HELD'});
   const physical=async(skill,args)=>{
     expect(await call(alice,'action_execute',{...base,requestId:randomUUID(),skill,args:{actorId,...args}})).toMatchObject({state:'verified'});
   };
   await physical('approachAndInteract',{targetId:stationId,action:'open'});
   await physical('approachAndPickup',{targetId:objectId});
   expect(await action('pickup',{objectId})).toMatchObject({value:{status:'carrying'}});
   expect(await action('deliver',{objectId})).toMatchObject({code:'PRODUCT_STILL_HELD'});
   await physical('approachAndPlace',{supportId:destinationId,surfaceId:'top'});
   expect(await action('deliver',{objectId})).toMatchObject({value:{status:'completed'}});
   expect((await read()).value.inventory[0]).toMatchObject({quantity:1,reserved:0});
   const file=await call(alice,'scene_save',{...base,format:'world-file'});
   expect(file).toMatchObject({error:false,value:{fileId:expect.any(String)}});
   base.worldSessionId=session.worldSessionId;
   const imported=await call(alice,'scene_import',{...base,requestId:randomUUID(),fileId:file.value.fileId});
   expect(imported.error,JSON.stringify(imported)).toBe(false);
   expect((await read()).value.orders[0]).toMatchObject({status:'completed',objectId});
   expect(await write({...create,orderId:'second'})).toMatchObject({error:false});
   for(const operation of ['claim','reserve','start','collect']){
     expect(await action(operation,{orderId:'second'})).toMatchObject({error:false});
   }
   expect((await read()).value.orders[1].objectId).toMatch(/^product_/);
 }finally{
   await Promise.allSettled(clients.map(client=>client.close()));await app.close();await rm(root,{recursive:true,force:true});
 }
},60000);
