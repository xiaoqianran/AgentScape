// Bound once by the trusted host; no browser-controlled account, world, role, paths or configuration.
import {createHash,randomUUID} from 'node:crypto';

export function homeStudioComputer(provider,{account,worldId,actorId}){
  if(![account,worldId,actorId].every(v=>typeof v==='string'&&v.length>0&&v.length<=128))throw Error('Invalid resident scope');
  const owner=Object.freeze({world:createHash('sha256').update(JSON.stringify([account,worldId])).digest('hex'),
    actor:actorId,session:randomUUID()});
  const runner=`import contextlib,runpy
class Output:
 def __init__(self): self.text=''
 def write(self,s): self.text=(self.text+s[:8192])[:8192]; return len(s)
 def flush(self): pass
out=Output()
try:
 with contextlib.redirect_stdout(out),contextlib.redirect_stderr(out): runpy.run_path('studio.py',run_name='__main__')
finally:
 with open('studio-output.txt','w',encoding='utf-8') as f: f.write(out.text)
`;
  let mode,closed=false,queue=Promise.resolve();
  const serial=fn=>{const value=queue.then(fn);queue=value.catch(()=>{});return value;};
  const stop=async()=>{await provider.close(owner);mode=undefined;};
  async function execute(action,input){
    if(closed)throw Error('Private workbench closed');
    return serial(async()=>{
      if(closed)throw Error('Private workbench closed');
      if(action==='disconnect'){await stop();return {closed:true};}
      if(action==='connect'){
        if(!['linux-cli','linux-desktop','windows-desktop'].includes(input))throw Error('Invalid profile');
        if(mode&&mode!==input)await stop();
        mode=input;
        if(mode==='linux-cli')return {mode};
        return {mode,...await provider.desktop(owner,mode,{action:'frame'})};
      }
      if(!mode)throw Error('Explicit connect required');
      if(mode==='linux-cli'&&action==='run'){
        if(typeof input!=='string'||!input.length||input.length>16000)throw Error('Expected bounded Python source');
        const result=await provider.runProject(owner,{project:{version:1,files:{'studio.py':input,'studio-run.py':runner}},run:['studio-run.py'],export:['studio-output.txt']});
        return {exitCode:result.exitCodes[0],output:result.project?.files?.['studio-output.txt']??''};
      }
      if(mode!=='linux-cli'&&action==='desktop')return provider.desktop(owner,mode,input);
      throw Error('Private workbench action unavailable');
    });
  }
  return {execute,async close(){closed=true;await serial(stop);}};
}
