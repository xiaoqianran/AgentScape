// Explicitly opt-in; not imported by any SDK or test runner.
import assert from 'node:assert/strict';
import {modalComputerProvider} from './index.mjs';

if (process.argv.length !== 3 || process.argv[2] !== '--live')
  throw new Error('Not running: pass --live only after authorizing two CPU Sandboxes');
const computer = modalComputerProvider({python:process.env.MODAL_HOST_PYTHON,app:process.env.AGENTSCAPE_MODAL_APP});
const owner = {world:'smoke',actor:'operator',session:'first'};
const files = {
  'make.mjs': "import {writeFileSync} from 'node:fs'; writeFileSync('start.txt','hello');",
  'check.py': "from pathlib import Path\np=Path('start.txt')\nassert p.read_text()=='hello'\nPath('answer.txt').write_text('hello again')\n",
};
const first = await computer.runProject(owner,{
  project:{version:1,files},run:['make.mjs','check.py'],export:['answer.txt'],
});
assert.deepEqual(first.exitCodes,[0,0]);
assert.equal(first.project.files['answer.txt'],'hello again');
const second = await computer.runProject({...owner,session:'reopen'},{
  project:{version:1,files:{...first.project.files,
    'check.py':"from pathlib import Path\nassert Path('answer.txt').read_text()=='hello again'\nassert not Path('make.mjs').exists()"}},
  run:['check.py'],export:[],
});
assert.deepEqual(second.exitCodes,[0]);
console.log('Node + Python, selected file restore, two confirmed terminations: OK.');
