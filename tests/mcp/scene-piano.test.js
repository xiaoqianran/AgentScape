import {it,expect} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {StudioLiveBridgeClient} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {mountScenePianoKeys} from '../../application/scene/ScenePiano.js';

const origin='http://127.0.0.1:5173';
const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Keys over owner MCP',
  environment:{type:'builtin',id:'monument-hall'},objects:[
    {id:'keys',asset:'builtin://grand_piano',level:'physical',transform:{position:[0,0,0]}},
    {id:'performer',asset:'builtin://agent',level:'physical',transform:{position:[0,0,1.5]}}
  ]};

it('discovers and invokes a real scene piano over paired owner MCP without exposing project actions to a resident token',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'agentscape-keys-mcp-'));
  const token=randomBytes(32).toString('hex');
  let app,scene,page,mounted,client,role;
  const connect=async(endpoint,credential)=>{
    const c=new Client({name:'scene-piano-test',version:'1'});
    await c.connect(new StreamableHTTPClientTransport(new URL(endpoint),{requestInit:{headers:{Authorization:'Bearer '+credential}}}));
    return c;
  };
  const call=async(c,name,args={})=>{
    const r=await c.callTool({name,arguments:args});
    return {isError:!!r.isError,...JSON.parse(r.content[0].text)};
  };
  try{
    app=await startServer({tokens:[{identity:'owner',token}],port:0,root,dataRoot:path.join(root,'assets')});
    const base=`http://127.0.0.1:${app.port}`;
    scene=await openScene({project});
    for(let i=0;i<30;i++)scene.step();
    mounted=mountScenePianoKeys(scene,{id:'keys',actorId:'performer'});
    page=new StudioLiveBridgeClient({world:managedHostWorld(scene),scene,serverUrl:base,
      fetchImpl:(url,init)=>fetch(url,{...init,headers:{...init.headers,Origin:origin}})});
    client=await connect(base+'/mcp',token);
    const pair=await call(client,'studio_pair_create');
    await page.connect(pair.pairCode);
    const worldSessionId=pair.worldSessionId;
    const observation=await call(client,'scene_observe',{worldSessionId,target:'keys',actor:'performer'});
    expect(observation).toMatchObject({isError:false,capabilities:expect.arrayContaining([
      expect.objectContaining({target:'keys',name:'press_key',available:true,source:'project'})
    ])});

    const grant=await call(client,'studio_actor_grant',{worldSessionId,actorId:'performer'});
    expect(grant.isError).toBe(false);
    role=await connect(base+grant.endpoint,grant.token);
    const interaction={action:'invoke',source:'project',target:'keys',actor:'performer',name:'press_key',args:{midi:60,velocity:.7}};
    const denied=await role.callTool({name:'scene_interact',arguments:{worldSessionId,requestId:randomUUID(),interaction}})
      .catch(()=>({isError:true}));
    expect(denied.isError).toBe(true);
    expect(mounted.read().lastPress).toBeNull();
    const job=await call(client,'scene_interact',{worldSessionId,requestId:randomUUID(),interaction});
    expect(job).toMatchObject({isError:false,status:'running',id:expect.stringMatching(/^job_/)});
    for(let i=0;i<24;i++){scene.step();await Promise.resolve();}
    const finished=await call(client,'scene_job',{worldSessionId,jobId:job.id});
    expect(finished).toMatchObject({isError:false,status:'succeeded',result:{verification:{status:'verified',evidence:{
      kind:'entity-key-travel',physicsVerified:false,note:{midi:60,timbre:'silent',source:'keys',released:true}
    }}}});
    expect(finished.result.verification.evidence.note.travel).toBeGreaterThanOrEqual(.006);
  }finally{
    await role?.close();await client?.close();await page?.disconnect();mounted?.dispose();scene?.close();
    await app?.close();await rm(root,{recursive:true,force:true});
  }
},30000);
