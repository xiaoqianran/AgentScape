// Live fixture: host-only; no arbitrary model code, no GPU or Internet.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {modalSessionProvider} from './index.mjs';
if(process.argv[2]!=='--live')throw Error('Explicit --live required');
const provider=modalSessionProvider({python:process.env.MODAL_HOST_PYTHON,
  app:process.env.AGENTSCAPE_MODAL_APP,volume:process.env.AGENTSCAPE_MODAL_VOLUME});
const alice={world:'volume-smoke',actor:'alice',session:'one'},next={...alice,session:'two'},bob={...alice,actor:'bob'};
const key=createHash('sha256').update(JSON.stringify([alice.world,alice.actor])).digest('hex');
const aSetup=`from pathlib import Path
p=Path('project')
p.mkdir(exist_ok=True)
(p/'index.html').write_text('<h1>Alice</h1>')
(p/'private.bin').write_bytes(bytes([0,1,255,42]))
Path('counter.txt').write_text('1')
`;
const aContinue=`from pathlib import Path
assert Path('project/index.html').read_text()=='<h1>Alice</h1>'
assert Path('project/private.bin').read_bytes()==bytes([0,1,255,42])
p=Path('counter.txt')
p.write_text(str(int(p.read_text())+1))
`;
const bSetup=`from pathlib import Path
assert not Path('counter.txt').exists()
assert not Path('project/index.html').exists()
assert not Path('/workspace/../residents/${key}/project/private.bin').exists()
p=Path('project')
p.mkdir(exist_ok=True)
(p/'index.html').write_text('<h1>Bob</h1>')
(p/'private.bin').write_bytes(bytes([2,3,4]))
Path('counter.txt').write_text('10')
`;
const bContinue=`from pathlib import Path
assert Path('project/index.html').read_text()=='<h1>Bob</h1>'
assert Path('project/private.bin').read_bytes()==bytes([2,3,4])
assert Path('counter.txt').read_text()=='10'
`;
const run=async(owner,files,entry,expected)=>{
  const t=performance.now();
  const result=await provider.runProject(owner,{project:{version:1,files},run:[entry],export:['counter.txt']});
  assert.deepEqual(result.exitCodes,[0]);assert.equal(result.project.files['counter.txt'],String(expected));
  console.log(JSON.stringify({actor:owner.actor,session:owner.session,entry,counter:expected,wallMs:Math.round(performance.now()-t)}));
};
try{
  await run(alice,{'setup.py':aSetup,'continue.py':aContinue},'setup.py',1);
  await run(alice,{},'continue.py',2);
  await provider.close(alice);console.log('alice session one completely closed');
  await run(next,{},'continue.py',3);
  await run(bob,{'setup.py':bSetup,'check.py':bContinue},'setup.py',10);
  await run(next,{},'continue.py',4);
  await run(bob,{},'check.py',10);
}finally{
  // alice and next are the same resident; only its current session may close.
  const settled=await Promise.allSettled([provider.close(next),provider.close(bob)]);
  if(settled.some(r=>r.status==='rejected')){
    await provider.close(alice).catch(()=>{});
    throw Error('A test lease did not confirm release');
  }
}
console.log('volume persistence and two-resident isolation OK');
