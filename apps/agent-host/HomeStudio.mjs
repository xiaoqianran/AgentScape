// Local, opt-in Home workbench. Browser/model inputs never identify an owner.
import {createAgentComputerHost} from './AgentComputer.mjs';
import {bindAgentCreativeTool} from './AgentCreativeTool.mjs';
import {bindAgentArtifactFile} from './AgentArtifactFile.mjs';
import {bindHomeResident} from './HomeResident.mjs';
import {runHomeDraft} from './HomeDraftRun.mjs';
import {createHomePublication} from './HomePublication.mjs';

const screens=['tv-a','tv-b'], pagePath='bulletin.html';
const deny=()=>{throw new Error('HOME_STUDIO_UNAVAILABLE');};
export async function createHomeStudio(browser,{directory,worldId='interactive-home',actorId='helper',
  adapter,modelId='manual',grantMs=60*60*1000,onDisplay=()=>{}}) {
  if(!Number.isSafeInteger(grantMs)||grantMs<1||grantMs>86400000)deny();
  const principal={}, scope={directory,worldId,actorId,principal};
  const computer=createAgentComputerHost(browser,{owners:[{actorId,principal}],creative:true,ttlMs:3600000});
  const tv=new Map(screens.map(id=>[id,{}])), timers=new Map();
  const resident=bindHomeResident(scope), draft=bindAgentArtifactFile(computer,scope);
  const creative=bindAgentCreativeTool(computer,scope);
  const lifetime=new AbortController();let publication,closed=false,busy=false;
  async function close(){closed=true;lifetime.abort();for(const t of timers.values())clearTimeout(t);
    publication?.close();await computer.close();}
  try {
    publication=await createHomePublication(computer,{...scope,displays:screens.map(displayId=>({worldId,displayId,principal:tv.get(displayId)}))});
    let state=await resident.open(principal,{roomId:'study',workspaceId:'desk',adapterId:adapter?.id??'manual',modelId});
    const canAuthor=()=>!!adapter&&adapter.id===state.adapterId&&modelId===state.modelId&&
      (adapter.isAvailable===undefined||adapter.isAvailable()===true);
    const run=(action,rest={})=>creative.execute({action,...rest});
    const open=()=>run('open');
    await open();await draft.load();
    await publication.restore(principal);
    const notify=(id,active)=>Promise.resolve(onDisplay(id,active)).catch(()=>{});
    function expires(id){
      clearTimeout(timers.get(id));
      const until=publication.activeUntil(tv.get(id));
      timers.set(id,setTimeout(()=>{void notify(id,false);},Math.max(0,until-Date.now())));
      timers.get(id).unref();
    }
    for(const id of screens){
      try{await publication.resume(principal,id);expires(id);}
      catch(e){if(e.code!=='PUBLICATION_FORBIDDEN')throw e;}
    }
    async function source(){const {paths}=await run('list');return paths.includes(pagePath)?(await run('read',{path:pagePath})).content:'';}
    async function changeDraft(edit){
      const before=await computer.dispatch(principal,{actorId,action:'artifact.export'});
      try{const value=await edit();await draft.save();return value;}
      catch(e){await open();await computer.dispatch(principal,{actorId,action:'artifact.import',snapshot:before});throw e;}
    }
    async function execute(action,value) {
      if(closed||busy)deny();busy=true;
      try{
        if(action==='revoke'){
          if(!tv.has(value))deny();
          try{await publication.revoke(principal,value);}finally{clearTimeout(timers.get(value));await notify(value,false);}
          return;
        }
        await open();
        if(action==='select'){
          if(value!=='manual'&&(!adapter||value!==adapter.id))deny();
          state=await resident.select(principal,value==='manual'?{adapterId:'manual',modelId:'manual'}:{adapterId:adapter.id,modelId});
        }
        if(action==='read'||action==='select')return {resident:state.residentId,world:state.worldId,content:await source(),
          selection:state.adapterId,model:state.modelId,offered:adapter?.id,canAuthor:canAuthor()};
        if(action==='save')return await changeDraft(()=>run('write',{path:pagePath,content:value}));
        if(action==='preview'){await run('preview',{path:pagePath});return (await run('frame')).data;}
        if(action==='publish'){
          if(!tv.has(value))deny();
          const {version}=await publication.publish(principal,{path:pagePath});
          try{await publication.grant(principal,{displayId:value,version,expiresAt:Date.now()+grantMs});}
          catch(e){await notify(value,false);throw e;}
          expires(value);await notify(value,true);return version;
        }
        if(action==='author'&&canAuthor()){
          if(typeof value!=='string'||!value.trim()||value.length>4000)deny();
          // Same registered adapter run contract; no MCP world edits or grant/publish capabilities.
          // This owner-approved task has exactly one tool, which expires at the end of this run.
          return await changeDraft(async()=>{await runHomeDraft(adapter,creative,value+'\nWrite the finished private static page to bulletin.html. Do not publish.',
            AbortSignal.any([lifetime.signal,AbortSignal.timeout(60000)]));
          await open();const page=await source();if(!page)deny();return page;});
        }
        deny();
      }finally{busy=false;}
    }
    return Object.freeze({execute,frame:id=>tv.has(id)?publication.frame(tv.get(id)):deny(),close});
  }catch(e){await close();throw e;}
}
