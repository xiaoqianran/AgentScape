// Offline only: never launch a world or a browser when grading a saved episode.
import {readFile} from 'node:fs/promises';
import {judgeHomeWorkspace} from '../benchmarks/home-workspace-judge.mjs';

try {
  const [file,stage='after']=process.argv.slice(2);
  if (!file) throw Error('Usage: node dev/acceptance/score-home-workspace.mjs <evidence.json> [stage]');
  const data=JSON.parse(await readFile(file,'utf8'));
  if (!data||!Object.hasOwn(data,'before')||!Object.hasOwn(data,stage)) throw Error('Missing before or requested stage');
  const result=judgeHomeWorkspace(data.before,data[stage]);
  console.log(JSON.stringify({stage,...result}));
  process.exitCode=result.status==='verified'?0:1;
} catch(error) {console.error(error.message);process.exitCode=2;}
