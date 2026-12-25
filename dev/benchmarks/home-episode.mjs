// Offline unless --model is explicitly selected. No private browser profile.
import {createInterface} from 'node:readline';
import {runHomeEpisode} from '../../apps/agent-host/HomeEpisode.js';
import {createHomeModelPolicy} from '../../apps/agent-host/HomeModelPolicy.js';
if (process.argv.includes('--help')) {
  console.log('Usage: node dev/benchmarks/home-episode.mjs [blind-a|blind-b|blind-c|blind-d|blind-e|desk] [--model]\n' +
    'If dependencies were installed without postinstall, run npm run libraries:build first.\nDefault: JSONL turns on stdout; send {"actionId":"current-id"} or {"done":true} on stdin. --model: call your explicitly configured model.');
  process.exit(0);
}

const token = process.argv[2] ?? 'blind-a';
if (!['blind-a','blind-b','blind-c','blind-d','blind-e','desk'].includes(token)) throw new Error('Expected blind-a, blind-b, blind-c, blind-d, blind-e or desk');
if (process.argv.slice(3).some(arg => arg !== '--model')) throw new Error('Only optional argument: --model');
// Never auto-select a model merely because the machine has credentials.
const model = process.argv.includes('--model') ? createHomeModelPolicy({configuration:{
  baseUrl:process.env.AGENTSCAPE_LLM_BASE_URL, modelId:process.env.AGENTSCAPE_LLM_MODEL,
  apiKey:process.env.AGENTSCAPE_LLM_API_KEY, disableThinking:process.env.AGENTSCAPE_LLM_DISABLE_THINKING==='1'
}}) : null;
const input = model ? null : createInterface({input:process.stdin, terminal:false});
const lines = input?.[Symbol.asyncIterator]();
const controller = new AbortController();
const abort = () => controller.abort();
process.once('SIGINT', abort);
const emit = value => process.stdout.write(JSON.stringify(value)+'\n');
let pool, episode;
try {
  if (token === 'desk') {
    const {openWorkspaceBenchCase} = await import('./home-workspace-cases.mjs');
    episode = await openWorkspaceBenchCase('standard');
  } else {
    const {openBenchmarkCases} = await import('./home-agent-cases.mjs');
    pool = await openBenchmarkCases();
    episode = await pool.open({token});
  }
  const result = await runHomeEpisode({
    ...episode, signal:controller.signal, timeoutMs:600000, maxSteps:48,
    decide:model ?? (async ({step, objective, observation, previous}) => {
      emit({type:'turn',step,objective,observation,previous});
      const {done,value} = await lines.next();
      if (done || value.length > 4096) throw new Error('Decision input unavailable');
      return JSON.parse(value);
    })
  });
  emit({type:'result',status:result.status,code:result.code,steps:result.steps,passed:result.verification?.passed === true});
  if (result.status !== 'completed') process.exitCode = 2;
} finally {
  process.removeListener('SIGINT', abort);
  input?.close();
  try { await episode?.close(); } finally { await pool?.close(); }
}
