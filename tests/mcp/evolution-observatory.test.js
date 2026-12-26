import {it,expect} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {observatoryCandidate,observatoryDraft,observatoryRecipe,observatoryCriteria} from '../../examples/evolution/observatoryInstrument.mjs';

it('creates, publishes, operates and restores a novel azimuth instrument through MCP',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'agentscape-observatory-'));
  const token=randomBytes(32).toString('hex'),otherToken=randomBytes(32).toString('hex');
  const app=await startServer({tokens:[{identity:'observatory-author',token},{identity:'other',token:otherToken}],port:0,root:path.join(root,'sessions'),dataRoot:path.join(root,'assets')});
  const client=new Client({name:'observatory-acceptance',version:'1'}),other=new Client({name:'unauthorized',version:'1'});
  const call=async(name,args={})=>{
    const response=await client.callTool({name,arguments:args});
    const body=JSON.parse(response.content[0].text);
    expect(response.isError,JSON.stringify(body)).toBeFalsy();
    return body;
  };
  const create=async()=>({worldSessionId:(await call('session_create')).worldSessionId});
  const interact=async(base,target,name)=>{
    const job=await call('scene_interact',{...base,requestId:randomUUID(),interaction:{action:'invoke',target,name,partName:'azimuth_pointer',source:'asset',actor:'agent_01',args:{}}});
    for(let i=0;i<1000;i++){
      const result=await call('scene_job',{...base,jobId:job.id});
      if(result.status!=='running')return result;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    throw new Error('observatory motor job did not finish');
  };
  const verified=(job,target)=>{
    expect(job.status,JSON.stringify(job)).toBe('succeeded');
    expect(job.result.verification.status).toBe('verified');
    expect(job.result.value).toMatchObject({physicsVerified:true,targetReached:true,settled:true,partName:'azimuth_pointer',evidenceKind:'joint-motor'});
    expect(job.result.value.error).toBeLessThanOrEqual(job.result.value.tolerance);
    expect(job.result.value.coordinate).toBeCloseTo(target,1);
    return job.result.value.coordinate;
  };
  try{
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
    await other.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+otherToken}}}));
    const author=await create();
    await call('scene_add_model',{...author,requestId:randomUUID(),model:observatoryCandidate.world.models[0]});
    const definition=await call('scene_object_definition',{...author,operation:'inspect',objectId:'instrument'});
    expect(definition.definition).toMatchObject(observatoryDraft);
    expect(definition.analysis.declared.motions[0]).toMatchObject({status:'candidate',physicsVerified:false});
        const visual=await call('scene_export_glb',{...author,options:{objectIds:['instrument']}});
    const response=await fetch('http://127.0.0.1:'+app.port+'/files/'+visual.fileId+'/content',{headers:{Authorization:'Bearer '+token}});
    expect(response.status).toBe(200);
    const bytes=Buffer.from(await response.arrayBuffer());
    expect(bytes.toString('ascii',0,4)).toBe('glTF');
    const gltf=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
    expect(gltf.nodes.some(node=>node.name==='Pivot')).toBe(true);
    expect(gltf.nodes.filter(node=>typeof node.mesh==='number').length).toBeGreaterThan(10);
    expect(gltf.materials.length).toBeGreaterThan(4);
    const published=await call('asset_publish_project',{...author,requestId:randomUUID(),objectId:'instrument'});
    expect(published.published).toBe(true);
    const trials=[];
    for(const [id,position] of [['north_azimuth',[0,0,7]],['east_azimuth',[4,0,7]]]){
      const base=await create();
      await call('scene_add_model',{...base,requestId:randomUUID(),model:{id,asset:published.reference,position,level:'interactive'}});
      const projected=await call('scene_observe',{...base,target:id});
      expect(projected.actions.some(action=>action.action==='open')).toBe(true);
      const criteria=[{id:'observation-stop',kind:'interaction-verified',targetId:id,capability:'OPEN',source:'physical-articulation',partName:'azimuth_pointer'}];
      const denied=await other.callTool({name:'scene_interact',arguments:{...base,requestId:randomUUID(),interaction:{action:'invoke',target:id,name:'open',partName:'azimuth_pointer',source:'asset',actor:'agent_01',args:{}}}});
      expect(denied.isError).toBe(true);
      expect(JSON.parse(denied.content[0].text).code).toBe('SESSION_NOT_FOUND');
      expect((await call('scene_verify',{...base,criteria})).value.status).not.toBe('world-accepted');
      const opened=verified(await interact(base,id,observatoryRecipe.steps[0].name),1.35);
      const observedProof=(await call('scene_verify',{...base,criteria})).value;
      expect(observedProof.status).toBe('world-accepted');
      expect(observedProof.checks[0].evidence.partName).toBe('azimuth_pointer');
      expect(observedProof.checks[0].evidence.result).toMatchObject({partName:'azimuth_pointer',physicsVerified:true,targetReached:true,settled:true});
      expect(observedProof.checks[0].evidence.result.coordinate).toBeCloseTo(opened,8);
      const closed=verified(await interact(base,id,observatoryRecipe.steps[1].name),0);
      const exactCriteria=observatoryCriteria.map(c=>({...c,targetId:id}));
      const closedProof=(await call('scene_verify',{...base,criteria:exactCriteria})).value;
      expect(closedProof.status).toBe('world-accepted');
      expect(closedProof.checks[0].evidence.partName).toBe('azimuth_pointer');
      expect(closedProof.checks[0].evidence.result.coordinate).toBeCloseTo(closed,8);
      const saved=await call('world_save',base);
      expect(saved.dependencies.some(d=>d.assetId===published.assetId)).toBe(true);
      const restored={worldSessionId:(await call('world_restore',{saveId:saved.saveId,requestId:randomUUID()})).worldSessionId};
      expect((await call('scene_verify',{...restored,criteria})).value.status).not.toBe('world-accepted');
      const repeated=verified(await interact(restored,id,'open'),1.35);
      verified(await interact(restored,id,'close'),0);
      trials.push({id,opened,closed,repeated});
      for(const item of [restored,base])await call('session_close',item);
    }
    const blocked=await create();
    await call('scene_add_model',{...blocked,requestId:randomUUID(),model:{id:'blocked_instrument',asset:published.reference,position:[0,0,7],level:'interactive'}});
    // Stand-alone commission lock: its stem is outside the dial and the stop
    // projects into the pointer's swept sector without initial penetration.
    const lock={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Commissioning stop',type:'commissioning_stop',
      components:[
        {id:'Stem',shape:'box',parent:null,position:[.39,.57,-.92],size:[.14,1.14,.14],color:'#66727a',collision:true},
        {id:'Stop',shape:'box',parent:null,position:[.39,1.15,-.62],size:[.18,.15,.60],color:'#a44c47',collision:true}
      ],motions:[]};
    await call('scene_add_model',{...blocked,requestId:randomUUID(),model:{id:'commissioning_stop',asset:lock,position:[0,0,7]}});
    const stalled=await interact(blocked,'blocked_instrument','open');
    console.log('OBSERVATORY_BLOCKED',JSON.stringify({coordinate:stalled.result?.value?.coordinate,error:stalled.result?.value?.error,reason:stalled.result?.value?.reason,attribution:stalled.result?.value?.attribution}));
    expect(stalled.status).toBe('failed');
    expect(stalled.result.verification.status).toBe('unverified');
    expect(stalled.result.value).toMatchObject({reason:'STALL',targetReached:false,settled:false,physicsVerified:false,statePromoted:false,partName:'azimuth_pointer'});
    expect(stalled.result.value.error).toBeGreaterThan(stalled.result.value.tolerance);
    expect(stalled.result.value.attribution.contactEvidence.some(contact=>contact.source.objectId==='blocked_instrument'&&contact.source.partName==='azimuth_pointer'&&contact.target.objectId==='commissioning_stop'&&contact.evidenceKind==='solver-contact')).toBe(true);
    expect(stalled.result.value.attribution.blockerCandidates.some(item=>item.objectId==='commissioning_stop')).toBe(true);
    expect((await call('scene_verify',{...blocked,criteria:[{id:'blocked',kind:'interaction-verified',targetId:'blocked_instrument',capability:'OPEN',source:'physical-articulation',partName:'azimuth_pointer'}]})).value.status).not.toBe('world-accepted');
    await call('session_close',blocked);
    console.log('OBSERVATORY_ACCEPTANCE',JSON.stringify(trials));
    await call('session_close',author);
  }finally{
    await other.close().catch(()=>{});await client.close().catch(()=>{});await app.close();await rm(root,{recursive:true,force:true});
  }
},120000);
