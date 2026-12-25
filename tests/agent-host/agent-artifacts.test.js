import {expect,it} from 'vitest';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';
import {bindAgentCreativeTool} from '../../apps/agent-host/AgentCreativeTool.mjs';

function host(creative=true) {
  const principal={},actorId='student';
  const browser={newContext:async()=>({route:async()=>{},newPage:async()=>({setContent:async()=>{}}),close:async()=>{}})};
  const h=createAgentComputerHost(browser,{owners:[{principal,actorId}],creative});
  return {h,tool:bindAgentCreativeTool(h,{principal,actorId}),run:(action,opts={})=>h.dispatch(principal,{actorId,action,...opts})};
}
it('keeps the legacy mode closed to all creative commands',async()=>{
  const {h,run,tool}=host(false);try{
    await run('open');await expect(tool.execute({action:'list'})).rejects.toMatchObject({code:'WORKSPACE_BAD_COMMAND'});
  }finally{await h.close();}
});
it('accounts UTF-8 bytes and files per owner without dropping valid contents on error',async()=>{
  const {h,run,tool}=host();try{
    await tool.execute({action:'open'});
    const write=(path,content)=>tool.execute({action:'write',path,content});
    const text='字'.repeat(5461)+'Z'; // 16384 UTF-8 bytes
    for(let i=0;i<8;i++)await write(i+'.txt',text);
    await expect(write('0.txt',text+'!')).rejects.toMatchObject({code:'ARTIFACT_BAD_CONTENT'});
    await expect(write('extra.txt','1')).rejects.toMatchObject({code:'ARTIFACT_QUOTA'});
    await write('0.txt','');
    for(let i=8;i<32;i++)await write(i+'.txt','');
    await expect(write('extra.txt','')).rejects.toMatchObject({code:'ARTIFACT_QUOTA'});
    const state=await run('artifact.export');
    expect(state.files).toHaveLength(32);
    expect((await run('artifact.read',{path:'1.txt'})).content).toBe(text);
    await expect(run('artifact.import',{snapshot:{version:1,files:[state.files[0],state.files[0]]}})).rejects.toMatchObject({code:'ARTIFACT_BAD_SNAPSHOT'});
    expect(await run('artifact.export')).toEqual(state);
    await tool.execute({action:'delete',path:'1.txt'});await write('extra.txt','ok');
    // Even a caller that modifies its schema copy cannot add host-only commands.
    tool.definition.inputSchema.properties.action.enum.push('export');
    await expect(tool.execute({action:'export'})).rejects.toMatchObject({code:'ARTIFACT_BAD_COMMAND'});
  }finally{await h.close();}
});
