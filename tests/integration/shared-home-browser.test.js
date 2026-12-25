import {existsSync} from 'node:fs';
import {chromium} from '@playwright/test';
import {expect,it} from 'vitest';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';
import {createSharedHomeCase} from '../../dev/benchmarks/shared-home-case.js';

const executablePath=process.env.CHROMIUM_PATH || chromium.executablePath();
it.skipIf(!existsSync(executablePath))('binds different private browser contexts to the two actors in the public room',async()=>{
  const browser=await chromium.launch({executablePath});
  let f;
  try{
    f=await createSharedHomeCase({createComputer:owners=>createAgentComputerHost(browser,{owners})});
    const [a,b]=f.agents;
    await Promise.all([a.workspace({action:'open'}),b.workspace({action:'open'})]);
    expect(browser.contexts()).toHaveLength(2);
    const av=await a.workspace({action:'observe'}),bv=await b.workspace({action:'observe'});
    const type={action:'type',view:av.view,element:'desk-note',text:'private rehearsal'};
    expect(()=>b.workspace({...type,actorId:'guest'})).toThrow('HOME_BAD_COMMAND');
    expect(()=>a.workspace({action:'artifact.export'})).toThrow('HOME_BAD_COMMAND');
    await expect(b.workspace(type)).rejects.toMatchObject({code:'WORKSPACE_STALE_VIEW'});
    await a.workspace(type);
    const note=async p=>(await p.workspace({action:'observe'})).elements.find(e=>e.id==='desk-note').value;
    expect(await note(a)).toBe('private rehearsal');expect(await note(b)).toBe('');
    expect((await b.workspace({action:'observe'})).view).not.toBe(bv.view);
  }finally{try{await f?.close();expect(browser.contexts()).toHaveLength(0);}finally{await browser.close();}}
},30000);
