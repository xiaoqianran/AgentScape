import {describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {StudioLiveBridge} from '../../apps/mcp-server/StudioLiveBridge.js';
import {ActorRoleRegistry,registerActorTools} from '../../apps/mcp-server/ActorRoleRegistry.js';
const object={id:'known',label:'Known',type:'native-component',position:[1,0,1],visibility:'visible',actionHints:[{name:'pickup',source:'native-physics'}]};
function fixture(){
  let now=0,tick=1,obs=[object],heldObject=null,selfActions=[];
  const bridge=new StudioLiveBridge({now:()=>now});
  const studio=bridge.registerAuto(randomUUID(),'world','runtime');
  const worldSessionId=studio.worldSessionId;
  const roles=new ActorRoleRegistry(bridge,{now:()=>now});
  const grant=(actorId='a')=>roles.grant('owner',{worldSessionId,actorId,ttlSeconds:60});
  bridge.call=vi.fn(async(_owner,_world,method,args)=>{
    if(method==='perception')return {observations:[{actorId:args.actorIds[0],view:'actor',status:'observed',tick,observations:obs,heldObject,selfActions,lastSeen:[{id:'owner-secret'}]}]};
    if(method==='actorRoleInteract')return {id:'job_'+randomUUID(),status:'running'};
    return {id:args.jobId,status:'succeeded',result:{verification:{status:'verified',evidence:{hidden:'secret'}}}};
  });
  return {bridge,studio,roles,grant,worldSessionId,time:v=>now=v,report:(o,t,h=null,s=[])=>{obs=o;tick=t;heldObject=h;selfActions=s;}};
}
describe('server-issued actor roles',()=>{
  it('binds immutable actor/runtime ownership, rejects duplicate role, expires and revokes without touching other roles',()=>{
    const f=fixture(),a=f.grant(),b=f.grant('b');
    expect(()=>f.grant()).toThrow('ROLE_ALREADY_GRANTED');
    expect(()=>f.roles.grant('other',{worldSessionId:f.worldSessionId,actorId:'c',ttlSeconds:60})).toThrow('SESSION_NOT_FOUND');
    expect(f.roles.authenticate(a.token).actorId).toBe('a');
    expect(f.roles.revoke('other',a.grantId)).toEqual({revoked:false});
    expect(f.roles.revoke('owner',a.grantId)).toEqual({revoked:true});
    expect(f.roles.authenticate(a.token)).toBeNull();
    expect(f.roles.authenticate(b.token).actorId).toBe('b');
    f.time(60001);expect(f.roles.authenticate(b.token)).toBeNull();
  });

  it('keeps human-paired navigation scopes restricted to declared actors and one runtime',async()=>{
    const bridge=new StudioLiveBridge();
    const pair=bridge.pair('owner');
    expect(()=>bridge.connect(pair.pairCode,'life-runtime',{worldId:'life-district',navigationActors:['a','a']})).toThrow('STUDIO_ROLE_SCOPE_INVALID');
    const session=bridge.connect(pair.pairCode,'life-runtime',{worldId:'life-district',navigationActors:['a','b']});
    const registry=new ActorRoleRegistry(bridge),grant=id=>registry.grant('owner',{worldSessionId:pair.worldSessionId,actorId:id,ttlSeconds:60});
    expect(()=>grant('player')).toThrow('ROLE_ACTOR_UNAVAILABLE');
    const a=registry.authenticate(grant('a').token);
    bridge.call=vi.fn(async(_owner,_world,method,args)=>{
      if(method==='actorRolePerception')return {observations:[{actorId:args.actorIds[0],view:'actor',status:'observed',tick:1,observations:[object],selfActions:[{source:'project',name:'stand',target:'known'}]}]};
      return {id:'job_'+randomUUID(),status:'running'};
    });
    expect((await registry.observe(a)).observations[0].actionHints).toEqual([]);
    await expect(registry.interact(a,randomUUID(),{action:'pickup',target:'known'})).rejects.toThrow('ROLE_ACTION_FORBIDDEN');
    await expect(registry.interact(a,randomUUID(),{action:'stand',target:'known'})).rejects.toThrow('ROLE_ACTION_FORBIDDEN');
    await registry.interact(a,randomUUID(),{action:'navigate',position:[1,0,1]});
    expect(bridge.call.mock.calls.map(c=>c[2])).toEqual(['actorRolePerception','actorRoleInteract']);
    expect(()=>bridge.updateWorld(pair.worldSessionId,session.studioToken,'other','new-runtime')).toThrow('WORLD_RUNTIME_CHANGED');
    expect(registry.active(a)).toBe(false);
    bridge.dispose();
  });

  it('invalidates grants on runtime switch even when the same runtime ID comes back',()=>{
    const f=fixture(),a=f.grant();
    f.bridge.updateWorld(f.worldSessionId,f.studio.studioToken,'other','runtime2');
    f.bridge.updateWorld(f.worldSessionId,f.studio.studioToken,'world','runtime');
    expect(f.roles.authenticate(a.token)).toBeNull();
  });
  it('maintains grant-local observation history and rejects unknown targets/cross-role jobs, namespaces retries',async()=>{
    const f=fixture(),a=f.roles.authenticate(f.grant().token),b=f.roles.authenticate(f.grant('b').token);
    const initial=await f.roles.observe(a);
    expect(initial.lastSeen).toEqual([]);
    f.report([],2);expect((await f.roles.observe(b)).lastSeen).toEqual([]);
    expect((await f.roles.observe(a)).lastSeen[0]).toMatchObject({id:'known',locationStatus:'unconfirmed'});
    await expect(f.roles.interact(a,randomUUID(),{action:'pickup',target:'known'})).rejects.toThrow('ROLE_TARGET_UNAVAILABLE');
    f.report([object],3);await f.roles.observe(a);await f.roles.observe(b);
    const rid=randomUUID(),action={action:'pickup',target:'known'};
    const started=await f.roles.interact(a,rid,action);
    expect(await f.roles.interact(a,rid,action)).toEqual(started);
    await expect(f.roles.interact(a,rid,{action:'navigate',position:[0,0,0]})).rejects.toThrow('IDEMPOTENCY_CONFLICT');
    const second=await f.roles.interact(b,rid,action);
    expect(second.id).not.toBe(started.id);
    const commands=f.bridge.call.mock.calls.filter(c=>c[2]==='actorRoleInteract');
    expect(commands.map(c=>c[3].interaction.actor)).toEqual(['a','b']);
    expect(commands[0][4].requestId).not.toBe(commands[1][4].requestId);
    await expect(f.roles.job(b,started.id,'job')).rejects.toThrow('ROLE_JOB_UNAVAILABLE');
    await expect(f.roles.job(b,started.id,'cancel')).rejects.toThrow('ROLE_JOB_UNAVAILABLE');
    expect(await f.roles.job(a,started.id,'job')).toEqual({id:started.id,status:'succeeded',verification:'verified'});
    await expect(f.roles.interact(a,randomUUID(),action)).rejects.toThrow('ROLE_OBSERVE_FIRST');
    f.report([],4,'known');expect((await f.roles.observe(a)).lastSeen).toEqual([]);
  });

  it('distinguishes rejected busy requests from unknown results without revealing diagnostic details',async()=>{
    const f=fixture(),role=f.roles.authenticate(f.grant().token),defs=new Map();
    registerActorTools({registerTool(name,options,handler){defs.set(name,handler);}},f.roles,role);
    const handler=defs.get('scene_perception');
    for(const [raw,expected] of [['SCENE_BUSY','ROLE_BUSY'],['STUDIO_BUSY','ROLE_BUSY'],['PROJECT_BUSY','ROLE_BUSY'],['STUDIO_RESULT_UNKNOWN','ROLE_RESULT_UNKNOWN'],['HIDDEN_OBJECT_ID','ROLE_ACTION_FAILED']]){
      f.bridge.call.mockRejectedValueOnce(Object.assign(new Error('secret diagnostics'),{code:raw}));
      const response=await handler({});
      expect(response.isError).toBe(true);
      expect(JSON.parse(response.content[0].text)).toEqual({code:expected});
    }
  });

  it('validates bounded route chains without accepting an actor override, idempotent owner binding',async()=>{
    const f=fixture(),role=f.roles.authenticate(f.grant().token),rid=randomUUID();
    await f.roles.observe(role);
    await expect(f.roles.interact(role,randomUUID(),{action:'navigate_route',actor:'b',positions:[[0,0,0],[1,0,1]]})).rejects.toThrow();
    await expect(f.roles.interact(role,randomUUID(),{action:'navigate_route',positions:Array.from({length:9},()=>[0,0,0])})).rejects.toThrow();
    await expect(f.roles.interact(role,randomUUID(),{action:'navigate_route',positions:[[0,0,0]]})).rejects.toThrow();
    const intent={action:'navigate_route',positions:[[0,0,0],[1,0,1]]};
    const started=await f.roles.interact(role,rid,intent);expect(await f.roles.interact(role,rid,intent)).toEqual(started);
    expect(role.actionCount).toBe(2);role.actionCount=127;await f.roles.observe(role);
    await expect(f.roles.interact(role,randomUUID(),intent)).rejects.toThrow('ROLE_ACTION_LIMIT');
    expect(f.bridge.call.mock.calls.filter(c=>c[2]==='actorRoleInteract').map(c=>c[3].interaction)).toEqual([{...intent,actor:'a'}]);
  });

  it('allows only explicit visible seat actions and own stand, not arbitrary project calls',async()=>{
    const f=fixture(),role=f.roles.authenticate(f.grant().token);
    f.report([{...object,actionHints:[{source:'project',name:'sit',actorAccess:'visible'},{source:'project',name:'stand'},{source:'project',name:'reset'}]}],2);
    expect((await f.roles.observe(role)).observations[0].actionHints).toEqual([{source:'project',name:'sit',actorAccess:'visible'}]);
    await expect(f.roles.interact(role,randomUUID(),{action:'stand',target:'known'})).rejects.toThrow('ROLE_TARGET_UNAVAILABLE');
    await expect(f.roles.interact(role,randomUUID(),{action:'sit',target:'unknown'})).rejects.toThrow('ROLE_TARGET_UNAVAILABLE');
    const id=randomUUID(),body={action:'sit',target:'known'};
    const sit=await f.roles.interact(role,id,body);expect(await f.roles.interact(role,id,body)).toEqual(sit);
    f.report([],3,null,[{target:'known',source:'project',name:'stand',private:'secret'}]);
    expect((await f.roles.observe(role)).selfActions).toEqual([{target:'known',source:'project',name:'stand'}]);
    await f.roles.interact(role,randomUUID(),{action:'stand',target:'known'});
    const commands=f.bridge.call.mock.calls.filter(c=>c[2]==='actorRoleInteract').map(c=>c[3].interaction);
    expect(commands).toEqual(['sit','stand'].map(name=>({action:'invoke',actor:'a',target:'known',name,source:'project',args:{}})));
  });
  it('projects only terminal movement refusals on the initiating grant and movement job',async()=>{
    const f=fixture(),role=f.roles.authenticate(f.grant().token),other=f.roles.authenticate(f.grant('b').token);
    const move={action:'navigate',position:[1,0,1]},chain={action:'navigate_route',positions:[[0,0,0],[1,0,1]]};
    const receipt=(id,reason,status='failed',verification='unverified')=>({id,status,result:{verification:{status:verification},value:{reason,
      hits:[{id:'unseen'}],carry:{clearance:{blocker:'private'}},projectedTarget:[8,7,6]}}});
    for(const [input,reason,status,stage] of [
      [move,'REQUESTED_TARGET_NOT_REACHED','projected','arrival'],[chain,'CARRIED_OBJECT_BLOCKED','blocked','traversal'],
      [move,'PHYSICS_BLOCKED','blocked','traversal'],[move,'NO_PATH','unreachable','planning'],
      [chain,'PARTIAL_PATH','unreachable','planning']
    ]){
      await f.roles.observe(role);
      const {id}=await f.roles.interact(role,randomUUID(),input);
      const failure=receipt(id,reason);
      Object.assign(failure.result.value,input===move?{status}:{status:'blocked',legs:[{status,reason,verified:false}]});
      f.bridge.call.mockResolvedValueOnce(failure);
      expect(await f.roles.job(role,id,'job')).toEqual({id,status:'failed',verification:'unverified',reason,navigationFailureStage:stage});
      const unknown=structuredClone(failure);
      unknown.result.value.reason='PRIVATE_PROVIDER_DETAIL';
      f.bridge.call.mockResolvedValueOnce(unknown);
      expect(await f.roles.job(role,id,'job')).toEqual({id,status:'failed',verification:'unverified',navigationFailureStage:stage});
      await expect(f.roles.job(other,id,'job')).rejects.toThrow('ROLE_JOB_UNAVAILABLE');
      for(const [terminal,proof] of [['running','unverified'],['cancelled','unverified'],['succeeded','verified'],['failed','verified']]){
        f.bridge.call.mockResolvedValueOnce({...failure,status:terminal,result:{...failure.result,verification:{status:proof}}});
        const result=await f.roles.job(role,id,'job');
        expect(result).not.toHaveProperty('reason');expect(result).not.toHaveProperty('navigationFailureStage');
      }
    }
    f.report([{...object,actionHints:[{source:'project',name:'sit',actorAccess:'visible'}]}],2);
    await f.roles.observe(role);
    const {id}=await f.roles.interact(role,randomUUID(),{action:'sit',target:'known'});
    const unrelated=receipt(id,'PHYSICS_BLOCKED');unrelated.result.value.status='blocked';
    f.bridge.call.mockResolvedValueOnce(unrelated);
    expect(await f.roles.job(role,id,'job')).toEqual({id,status:'failed',verification:'unverified'});
  });
  it('returns only role-local safe route counts and failure codes',async()=>{
    const f=fixture(),role=f.roles.authenticate(f.grant().token);
    await f.roles.observe(role);
    const started=await f.roles.interact(role,randomUUID(),{action:'navigate_route',positions:[[0,0,0],[1,0,1]]});
    f.bridge.call.mockResolvedValueOnce({id:started.id,status:'failed',result:{verification:{status:'unverified'},value:{requestedLegs:2,completedLegs:1,status:'blocked',reason:'PASSAGE_OCCUPIED',legs:[{status:'arrived',verified:true,position:[9,8,7],hidden:'secret'}]}}});
    expect(await f.roles.job(role,started.id,'job')).toEqual({id:started.id,status:'failed',verification:'unverified',requestedLegs:2,completedLegs:1,reason:'PASSAGE_OCCUPIED'});
    f.bridge.call.mockResolvedValueOnce({id:started.id,status:'failed',result:{verification:{status:'unverified'},value:{status:'blocked',requestedLegs:99,completedLegs:98,reason:'SECRET_OBJECT_ID'}}});
    expect(await f.roles.job(role,started.id,'job')).toEqual({id:started.id,status:'failed',verification:'unverified'});
  });
});

it('keeps returned observations detached from role authority and recall',async()=>{
  const f=fixture(),role=f.roles.authenticate(f.grant().token);
  const seen=await f.roles.observe(role);
  seen.observations[0].position[0]=9;
  seen.observations[0].actionHints[0].name='forged';
  expect(role.visible.get('known').actionHints[0].name).toBe('pickup');
  f.report([],2);
  const next=await f.roles.observe(role);
  expect(next.lastSeen[0].lastSeenPosition).toEqual([1,0,1]);
  next.lastSeen[0].lastSeenPosition[0]=7;
  expect((await f.roles.observe(role)).lastSeen[0].lastSeenPosition).toEqual([1,0,1]);
});
