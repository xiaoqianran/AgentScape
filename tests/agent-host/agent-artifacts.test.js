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


it('retains safe browser failure stages, closes failed capture pages, and preserves the private preview',async()=>{
  const principal={},actorId='student',pages=[];
  const browserError=Object.assign(new Error('PRIVATE synthetic browser details'),{name:'TimeoutError'});
  let timeout=true,closeFails=false;
  const context={route:async()=>{},close:async()=>{},newPage:async()=>{
    const index=pages.length;
    const page={context:()=>context,closed:false,setContent:async()=>{},
      evaluate:async()=>({text:'private draft'}),
      screenshot:async options=>{
        expect(options).toEqual({type:'png',timeout:5000});
        if(index>=2&&timeout)throw browserError;
        return Buffer.from('frame-'+index);
      },
      close:async()=>{page.closed=true;if(closeFails)throw Error('PRIVATE close details');}
    };
    pages.push(page);return page;
  }};
  const h=createAgentComputerHost({newContext:async()=>context},{owners:[{principal,actorId}],creative:true});
  const run=(action,opts={})=>h.dispatch(principal,{actorId,action,...opts});
  try{
    await run('open');
    await run('artifact.write',{path:'draft.html',content:'<p>private</p>'});
    await run('artifact.preview',{path:'draft.html'});
    const before=await (await run('artifact.frame')).text();
    const failure=await run('artifact.capture',{path:'draft.html'}).catch(error=>error);
    expect(failure).toMatchObject({message:'WORKSPACE_READ_FAILED',code:'WORKSPACE_READ_FAILED',diagnostic:{stage:'screenshot',reason:'timeout'}});
    expect(failure.cause).toBeUndefined();
    expect(JSON.stringify(failure)).not.toContain('PRIVATE synthetic browser details');
    expect(pages[2].closed).toBe(true);
    expect(pages[1].closed).toBe(false);
    expect(await (await run('artifact.frame')).text()).toBe(before);
    timeout=false;
    const captured=await run('artifact.capture',{path:'draft.html'});
    expect(await captured.frame.text()).toBe('frame-3');
    expect(pages[3].closed).toBe(true);
    timeout=true;closeFails=true;
    const cleanupError=await run('artifact.capture',{path:'draft.html'}).catch(error=>error);
    expect(cleanupError.diagnostic).toEqual({stage:'screenshot',reason:'timeout',cleanupReason:'browser-error'});
    expect(JSON.stringify(cleanupError)).not.toContain('PRIVATE close details');
  }finally{await h.close();}
});

it('does not cache a private preview page when its initial setup fails',async()=>{
  const principal={},actorId='student',pages=[];
  const context={route:async()=>{},close:async()=>{},newPage:async()=>{
    const index=pages.length;
    const page={context:()=>context,closed:false,setContent:async()=>{if(index===1)throw Error('secret source');},
      evaluate:async()=>({text:'fresh'}),close:async()=>{page.closed=true;}};
    pages.push(page);return page;
  }};
  const h=createAgentComputerHost({newContext:async()=>context},{owners:[{principal,actorId}],creative:true});
  const run=(action,opts={})=>h.dispatch(principal,{actorId,action,...opts});
  try{
    await run('open');
    await run('artifact.write',{path:'draft.html',content:'<p>synthetic</p>'});
    await expect(run('artifact.preview',{path:'draft.html'})).rejects.toMatchObject({code:'WORKSPACE_READ_FAILED',diagnostic:{stage:'setup-page',reason:'browser-error'}});
    expect(pages[1].closed).toBe(true);
    expect(await run('artifact.preview',{path:'draft.html'})).toEqual({path:'draft.html',text:'fresh'});
    expect(pages.length).toBe(3);
  }finally{await h.close();}
});
