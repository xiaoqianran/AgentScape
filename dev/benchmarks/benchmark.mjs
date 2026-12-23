import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { getBenchmarkLayout } from '../../application/tasks/BenchmarkLayouts.js';

const cabinetTask = JSON.parse(await readFile(new URL('./task.json', import.meta.url), 'utf8'));
const openTask = {
  ...cabinetTask,id:'AS-EMB-002',version:2,
  prompt:'Use the embodied agent to open the cabinet. Leave the cup inside and finish with empty hands.',
  criteria:[...cabinetTask.criteria.filter(check=>['open','no-unresolved'].includes(check.id)),{id:'inside',kind:'relation-exists',subject:'cup_01',predicate:'INSIDE',object:'cabinet_01'}],
  scoreCriteria:['open','open-at-finish']
};
const hearingTask = {...openTask,id:'AS-EMB-003',
  prompt:'Listen as agent_01 and open the object emitting the alarm. Finish with empty hands.',
  scoreCriteria:['heard','open','open-at-finish']};
const tasks = new Map([cabinetTask,openTask,hearingTask].map(task=>[task.id,task]));
function resolveTask(taskId, layout) {
  const base = tasks.get(taskId);
  if (!base) throw new Error('BENCHMARK_UNKNOWN_TASK');
  const refs = layout.refs;
  const idMap = { agent_01:refs.actorId, cabinet_01:refs.cabinetId, cup_01:refs.cupId, table_01:refs.tableId };
  const mapId = value => idMap[value] ?? value;
  const task = structuredClone(base);
  task.layout = layout.id;
  task.prompt = task.prompt.replace(/\bagent_01\b/g, refs.actorId);
  task.criteria = task.criteria.map(check => {
    const mapped = { ...check };
    if (mapped.targetId) mapped.targetId = mapId(mapped.targetId);
    if (mapped.subject) mapped.subject = mapId(mapped.subject);
    if (mapped.object) mapped.object = mapId(mapped.object);
    if (Array.isArray(mapped.objectAnyOf)) mapped.objectAnyOf = mapped.objectAnyOf.map(mapId);
    return mapped;
  });
  return task;
}
const actions = {
  approachAndInteract: 'Navigate to an object and execute a verified open or close action.',
  approachAndPickup: 'Navigate to an object and pick it up with the embodied agent.',
  approachAndPlace: 'Navigate to a support and place the held object on its surface.',
  navigateTo: 'Navigate the embodied agent to a world position.',
  moveObject: 'Editor transform; does not provide embodied pickup or placement evidence.'
};
function referenceFor(layout = 'a') {
  const refs = getBenchmarkLayout(layout).refs;
  return [
    ['approachAndInteract', {actorId:refs.actorId, targetId:refs.cabinetId, action:'open'}],
    ['approachAndPickup', {actorId:refs.actorId, targetId:refs.cupId}],
    ['approachAndPlace', {actorId:refs.actorId, supportId:refs.tableId, surfaceId:'top'}]
  ];
}

function revision() {
  const cwd = new URL('../../', import.meta.url);
  try {
    const git = (...args) => execFileSync('git', args, {cwd, encoding:'utf8', stdio:['ignore','pipe','ignore']}).trim();
    return {commit:git('rev-parse','HEAD'), dirty:Boolean(git('status','--porcelain'))};
  } catch { return {commit:null, dirty:null}; }
}

// One episode = one ephemeral MCP server and one isolated world.
// The model sees only describe() and call(); finish() belongs to the evaluator.
export async function createBenchmark(taskId=cabinetTask.id, { layout = 'a', setup = null } = {}) {
  const layoutDefinition = getBenchmarkLayout(layout);
  const task = resolveTask(taskId, layoutDefinition);
  const directory = await mkdtemp(path.join(tmpdir(), 'agentscape-bench-'));
  const token = randomBytes(32).toString('hex');
  const client = new Client({name:'agentscape-bench', version:'0.1.0'});
  const started = performance.now(), source = revision();
  let app, worldSessionId, closed = false, frozen = false, busy = false;
  const trace = [];
  async function close() {
    if (closed) return;
    closed = true;
    try { await client.close(); }
    finally {
      try { if (app) await app.close(); }
      finally { await rm(directory, {recursive:true, force:true}); }
    }
  }
  async function invoke(name, args) {
    const response = await client.callTool({name, arguments:args});
    const content = response.content?.find(item => item.type === 'text');
    if (!content) throw new Error('BENCHMARK_MCP_RESPONSE_MISSING');
    if (response.isError) {
      try { return {error:true, value:JSON.parse(content.text)}; }
      catch { return {error:true, value:content.text}; }
    }
    return {error:false, value:JSON.parse(content.text)};
  }
  async function checked(name, args) {
    const response = await invoke(name,args);
    if (response.error) throw new Error(name + ': ' + JSON.stringify(response.value));
    return response.value;
  }
  try {
    app = await startServer({
      tokens:[{identity:'benchmark',token}], port:0,
      root:path.join(directory,'sessions'), dataRoot:path.join(directory,'assets'),
      managerOptions:{maxSessions:1, hostOptions:{layout:layoutDefinition.id}}, codeExecution:{mode:'disabled'}
    });
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:' + app.port + '/mcp'), {
      requestInit:{headers:{Authorization:'Bearer ' + token}}
    }));
    ({worldSessionId} = await checked('session_create',{template:task.template}));
    const session = {worldSessionId};
    if (setup) await setup({ app, worldSessionId, session, host:app.manager.get('benchmark',worldSessionId).host });
    const hearing=task.id===hearingTask.id;
    if (hearing) {
      const world=app.manager.get('benchmark',worldSessionId).host.world;
      world.timeline.schedule(world.simulation.tick+1,{kind:'sound',source:layoutDefinition.refs.cabinetId,category:'alarm',radius:30,ticks:1800});
      world.simulation.step();
    }
    const definitions = (await client.listTools()).tools;
    const skills = await checked('skills_list',session);
    const tools = (hearing ? ['agent_hear'] : ['world_observe','object_inspect']).map(name => {
      const {description,inputSchema} = definitions.find(tool => tool.name === name);
      const schema = structuredClone(inputSchema);
      delete schema.properties.worldSessionId;
      schema.required = (schema.required || []).filter(key => key !== 'worldSessionId');
      schema.additionalProperties = false;
      return {name,description,inputSchema:schema};
    });
    for (const [name,description] of Object.entries(actions)) {
      if (hearing && name!=='approachAndInteract') continue;
      const skill = skills.find(item => item.name === name);
      if (!skill) throw new Error('BENCHMARK_SKILL_MISSING: ' + name);
      tools.push({name,description,inputSchema:skill.inputSchema});
    }
    const allowed = new Set(tools.map(tool => tool.name));

    return {
      describe() {
        return structuredClone({taskId:task.id, version:task.version, layout:layoutDefinition.id, prompt:task.prompt, maxCalls:task.maxCalls, tools});
      },
      async call(name, args = {}) {
        if (closed || frozen || busy) throw new Error('BENCHMARK_EPISODE_UNAVAILABLE');
        if (trace.length >= task.maxCalls) throw new Error('BENCHMARK_CALL_BUDGET_EXHAUSTED');
        const start = performance.now(), entry = {index:trace.length+1,name,args:structuredClone(args)};
        busy = true;
        trace.push(entry);
        try {
          let response;
          if (!allowed.has(name) || !args || typeof args !== 'object' || Array.isArray(args) ||
              Object.hasOwn(args,'worldSessionId') || Object.hasOwn(args,'requestId')) {
            response = {error:true,value:{code:'BENCHMARK_TOOL_FORBIDDEN'}};
          } else if (hearing && name==='approachAndInteract' && !(args.actorId===layoutDefinition.refs.actorId && args.action==='open' &&
              trace.some(row=>row.name==='agent_hear' && row.result?.value.sounds?.some(sound=>sound.category==='alarm' && sound.source===args.targetId)))) {
            response={error:true,value:{code:'BENCHMARK_UNOBSERVED_TARGET'}};
          } else if (Object.hasOwn(actions,name)) {
            response = await invoke('action_execute',{...session,skill:name,args,requestId:randomUUID()});
          } else {
            response = await invoke(name,{...args,...session});
          }
          entry.result = structuredClone(response);
          return response;
        } catch (error) {
          entry.infrastructureError = String(error.message);
          throw error;
        } finally {
          entry.durationMs = Math.round(performance.now()-start);
          busy = false;
        }
      },
      async finish() {
        if (closed || frozen || busy) throw new Error('BENCHMARK_EPISODE_UNAVAILABLE');
        frozen = true;
        if (trace.some(entry => entry.infrastructureError)) throw new Error('BENCHMARK_INFRASTRUCTURE_FAILURE');
        // Fixed criteria are never supplied by the model. Read live Runtime receipts,
        // not model messages, and bind the export to the same frozen episode.
        const verification = await checked('world_verify',{...session,criteria:task.criteria});
        const checks = verification.evidence.checks;
        if (checks.length !== task.criteria.length ||
            checks.some((check,index) => check.id !== task.criteria[index].id)) {
          throw new Error('BENCHMARK_CRITERIA_MISMATCH');
        }
        if (hearing) checks.push({id:'heard',verified:trace.some(row=>row.name==='agent_hear' &&
          row.result?.value.sounds?.some(sound=>sound.source===layoutDefinition.refs.cabinetId && sound.category==='alarm'))});
        // An OPEN receipt proves a past action, not the current joint pose.
        // Only tasks requiring a final open cabinet get this independent check.
        if (task.scoreCriteria.includes('open-at-finish')) {
          const world=app.manager.get('benchmark',worldSessionId).host.world;
          const target=world.store.get(layoutDefinition.refs.cabinetId).manifest.parts?.door?.targets?.open;
          const joint=Number.isFinite(target)?world.physics.getArticulationState(layoutDefinition.refs.cabinetId,'door',{target}):null;
          const verified=Number.isFinite(joint?.error)&&Number.isFinite(joint?.tolerance)&&joint.error<=joint.tolerance;
          checks.push({id:'open-at-finish',verified,evidence:joint??null,
            ...(!verified?{reason:joint?'JOINT_TARGET_MISMATCH':'JOINT_STATE_UNAVAILABLE'}:{})});
        }
        checks.push({id:'empty-hands',verified:verification.carry.status === 'empty',evidence:verification.carry});
        const goals = checks.filter(check => task.scoreCriteria.includes(check.id));
        if (!goals.length || goals.length !== task.scoreCriteria.length) throw new Error('BENCHMARK_SCORE_CRITERIA_MISMATCH');
        const exported = await checked('world_export',session);
        return {
          schema:'agentscape.benchmark-result',schemaVersion:1,taskId:task.id,taskVersion:task.version,layout:layoutDefinition.id,
          source,passed:checks.every(check => check.verified === true),
          score:goals.filter(check => check.verified === true).length/goals.length,
          checks,toolCalls:trace.length,elapsedMs:Math.round(performance.now()-started),
          trace:structuredClone(trace),snapshot:exported.snapshot
        };
      },
      close
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function episode(sequence, taskId, { layout = 'a', setup = null } = {}) {
  const task = taskId || cabinetTask.id;
  const layoutDefinition = getBenchmarkLayout(layout);
  const env = await createBenchmark(task, { layout: layoutDefinition.id, setup });
  try {
    if (task === hearingTask.id && JSON.stringify(sequence) === JSON.stringify(referenceFor(layoutDefinition))) {
      const observation = await env.call('agent_hear');
      const target = observation.value.sounds.find(sound => sound.category === 'alarm');
      if (target) await env.call('approachAndInteract', { actorId: layoutDefinition.refs.actorId, targetId: target.source, action: 'open' });
      return await env.finish();
    }
    for (const [name, args] of sequence) await env.call(name, args);
    return await env.finish();
  } finally { await env.close(); }
}

async function selfTestLayout(layoutId) {
  const layout = getBenchmarkLayout(layoutId);
  const { actorId, cabinetId, cupId, tableId } = layout.refs;
  const reference = referenceFor(layout);
  const heard = await episode(reference, hearingTask.id, { layout: layoutId });
  assert.equal(heard.passed,true);
  const guessed = await episode(reference.slice(0,1), hearingTask.id, { layout: layoutId });
  assert.equal(guessed.score,0);
  assert.equal(guessed.trace[0].result.value.code,'BENCHMARK_UNOBSERVED_TARGET');
  const opened = await episode(reference.slice(0,1), openTask.id, { layout: layoutId });
  assert.equal(opened.passed,true);
  const reclosed = await episode([reference[0],['approachAndInteract',{actorId,targetId:cabinetId,action:'close'}]], openTask.id, { layout: layoutId });
  assert.equal(reclosed.trace[1].result.value.state,'verified');
  assert.equal(reclosed.checks.find(check=>check.id==='open').verified,true);
  assert.equal(reclosed.checks.find(check=>check.id==='open-at-finish').verified,false);
  assert.equal(reclosed.passed,false);
  assert.equal(reclosed.score,.5);
  assert.equal((await episode([], openTask.id, { layout: layoutId })).passed,false);
  const positive = await episode(reference, cabinetTask.id, { layout: layoutId });
  assert.equal(positive.passed,true,JSON.stringify(positive.checks));
  assert.equal(positive.toolCalls,3);
  assert.ok(positive.trace.every(entry => entry.result.value.state === 'verified'));
  const empty = await episode([], cabinetTask.id, { layout: layoutId });
  assert.equal(empty.passed,false);
  assert.equal(empty.score,0);
  assert.equal(empty.toolCalls,0);
  assert.equal(empty.checks.find(check => check.id === 'pickup').verified,false);
  const finalPosition = positive.snapshot.objects.find(object => object.id === cupId).transform.position;
  const shortcut = await episode([['moveObject',{id:cupId,position:finalPosition}]], cabinetTask.id, { layout: layoutId });
  assert.equal(shortcut.passed,false);
  assert.equal(shortcut.trace[0].result.error,false);
  assert.equal(shortcut.checks.find(check => check.id === 'pickup').verified,false);
  assert.equal(shortcut.checks.find(check => check.id === 'place').verified,false);
  assert.ok(shortcut.score <= 0.25);
  let targetRemoved = false;
  const removing = await createBenchmark(cabinetTask.id, { layout: layoutId, setup: ({ host }) => {
    const afterStep = host.world.simulation.afterStep;
    host.world.simulation.afterStep = (state) => {
      afterStep?.(state);
      if (!targetRemoved && state.tick >= 3) {
        targetRemoved = true;
        host.world.remove(cupId);
      }
    };
  }});
  let removed;
  try {
    const pickup = await removing.call('approachAndPickup',{actorId,targetId:cupId});
    assert.equal(pickup.error,true);
    removed = await removing.finish();
    assert.equal(targetRemoved,true);
    assert.equal(removed.passed,false);
    assert.equal(removed.checks.find(check => check.id === 'pickup').verified,false);
    assert.equal(removed.checks.find(check => check.id === 'place').verified,false);
  } finally { await removing.close(); }
  const isolated = await createBenchmark(cabinetTask.id, { layout: layoutId });
  try {
    const forbidden = await isolated.call('world_verify',{});
    assert.equal(forbidden.error,true);
    assert.equal((await isolated.call('world_observe',{worldSessionId:'another-world'})).error,true);
    const observation = await isolated.call('world_observe',{});
    assert.equal(observation.value.total,4 + layout.occluders.length);
    const result = await isolated.finish();
    assert.equal(result.passed,false);
    await assert.rejects(() => isolated.call('world_observe'), /BENCHMARK_EPISODE_UNAVAILABLE/);
    return {passed:true,cases:[
      {name:'reference',passed:positive.passed,score:positive.score,calls:positive.toolCalls},
      {name:'empty',passed:empty.passed,score:empty.score,calls:empty.toolCalls},
      {name:'shortcut',passed:shortcut.passed,score:shortcut.score,calls:shortcut.toolCalls},
      {name:'reclosed-cabinet',passed:reclosed.passed,score:reclosed.score,calls:reclosed.toolCalls},
      {name:'target-removed-during-execution',passed:removed.passed,score:removed.score,calls:removed.toolCalls},
      {name:'scope-and-freeze',passed:true},
      {name:'hearing',passed:heard.passed,score:heard.score},{name:'guess-without-listening',passed:guessed.passed,score:guessed.score}
    ]};
  } finally { await isolated.close(); }
}

async function selfTest() {
  const layouts = {};
  const cases = [];
  for (const layoutId of ['a','b']) {
    const result = await selfTestLayout(layoutId);
    layouts[layoutId] = result;
    cases.push(...result.cases.map(item => ({ ...item, layout: layoutId,
      name: layoutId === 'a' ? item.name : 'layout-b:' + item.name })));
  }
  return { passed:Object.values(layouts).every(item => item.passed), layouts, cases };
}

// Small JSON-lines bridge for a future Python/Kaggle driver; no new HTTP API.
// stdout is reserved for protocol messages, diagnostic logs go to stderr.
async function serve(taskId, layout = 'a') {
  const task = taskId || cabinetTask.id;
  const layoutDefinition = getBenchmarkLayout(layout);
  const env = await createBenchmark(task, { layout: layoutDefinition.id });
  try {
    const lines = createInterface({input:process.stdin,crlfDelay:Infinity});
    for await (const line of lines) {
      try {
        const request = JSON.parse(line);
        if (request.op === 'describe') process.stdout.write(JSON.stringify(env.describe())+'\n');
        else if (request.op === 'call') process.stdout.write(JSON.stringify(await env.call(request.name,request.args))+'\n');
        else if (request.op === 'finish') {
          process.stdout.write(JSON.stringify(await env.finish())+'\n');
          break;
        } else throw new Error('BENCHMARK_UNKNOWN_OPERATION');
      } catch(error) {
        process.stdout.write(JSON.stringify({error:true,code:'BENCHMARK_REQUEST_FAILED',message:error.message})+'\n');
      }
    }
  } finally { await env.close(); }
}

function parseCli(argv) {
  let mode = '--reference', taskId = null, layout = 'a';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--layout') {
      layout = argv[++i];
      if (!layout) throw new Error('BENCHMARK_LAYOUT_REQUIRED');
      continue;
    }
    if (arg.startsWith('--')) { mode = arg; continue; }
    if (taskId === null) taskId = arg;
  }
  return { mode, taskId, layout };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  console.log = console.info = console.warn = console.debug = (...args) => console.error(...args);
  try {
    const { mode, taskId, layout } = parseCli(process.argv.slice(2));
    const layoutDefinition = getBenchmarkLayout(layout);
    if (mode === '--stdio') await serve(taskId, layoutDefinition.id);
    else if (mode === '--native-handoff') await import('./native-handoff.mjs');
    else if (mode === '--service-passage') {
      if (taskId !== null || layout !== 'a') throw new Error('BENCHMARK_SERVICE_PASSAGE_USES_FIXED_LAYOUT');
      const { runServicePassageBenchmark } = await import('./service-passage-report.mjs');
      const result = await runServicePassageBenchmark(revision());
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      if (!result.passed) process.exitCode = 1;
    }
    else if (mode === '--reference') {
      const task = taskId || cabinetTask.id;
      const reference = referenceFor(layoutDefinition);
      const result = await episode(task === openTask.id ? reference.slice(0,1) : reference, task, { layout: layoutDefinition.id });
      process.stdout.write(JSON.stringify(result,null,2)+'\n');
      if (!result.passed) process.exitCode = 1;
    } else if (mode === '--self-test') {
      process.stdout.write(JSON.stringify(await selfTest(),null,2)+'\n');
    } else throw new Error('Usage: node dev/benchmarks/benchmark.mjs [--reference [taskId]|--self-test|--stdio [taskId]|--native-handoff|--service-passage] [--layout a|b]');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
