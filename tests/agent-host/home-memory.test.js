import {afterEach,describe,expect,it,vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHomeMemory,runRememberedHomeEpisode} from '../../apps/agent-host/HomeMemory.js';
import {loadHomeMemory,saveHomeMemory} from '../../apps/agent-host/HomeMemoryFile.mjs';
import {createHomeModelPolicy} from '../../apps/agent-host/HomeModelPolicy.js';

const cfg = {worldId:'home',actorId:'ada',labels:['Cup'],landmarks:['Kitchen','Office'],goals:['find-cup']};
const make = () => createHomeMemory(cfg);
const dirs = [];
async function directory() { const d = await mkdtemp(join(tmpdir(),'home-memory-')); dirs.push(d); return d; }
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d,{recursive:true,force:true}); });

function episode(overrides) {
  let done = false;
  return {objective:'find the cup',observe:() => ({revision:6,exploration:{here:'Kitchen'},
    objects:[{label:'Cup',handle:'old-cup',position:[0,2,3]},{label:'opaque secret'}],
    actions:[{id:'old-navigation',label:'Navigate',verb:'navigate',targetLabel:'Office'}]}),
    decide:({observation}) => ({actionId:observation.actions[0].id}),
    act:() => { done = true; return {status:'applied'}; },verify:() => ({passed:done,secret:'private judge'}),
    ...overrides};
}
const play = (memory,config) => runRememberedHomeEpisode(memory,'find-cup',config);

describe('portable actor memory (history, never current world authority)', () => {
  it('projects only approved public observations and host confirmations; returns detached copies', async () => {
    const memory = make();
    expect((await play(memory,episode())).status).toBe('completed');
    const snap = memory.snapshot();
    expect(snap.seen).toEqual([{label:'Cup',episode:1,revision:6,landmark:'Kitchen'}]);
    expect(snap.visited.map(r=>r.label)).toEqual(['Kitchen','Office']);
    expect(snap.completed).toEqual([{goal:'find-cup',episode:1,steps:1}]);
    expect(JSON.stringify(snap)).not.toMatch(/old-cup|old-navigation|opaque secret|position|private judge|handle/);
    snap.seen[0].label = 'altered';
    expect(memory.snapshot().seen[0].label).toBe('Cup');
  });
  it.each(['stale','rejected','unknown'])('does not claim a destination or goal after a %s receipt', async status => {
    const memory = make();
    await play(memory,episode({act:() => ({status}),maxSteps:1}));
    expect(memory.snapshot().visited.map(r=>r.label)).toEqual(['Kitchen']);
    expect(memory.snapshot().completed).toEqual([]);
  });
  it('reads a saved actor in a fresh Node process: a moved cup is not visible and old success cannot complete a new run', async () => {
    const root = await directory(), memory = make();
    await play(memory,episode());
    await saveHomeMemory(root,memory);
    const test = [
      "import {loadHomeMemory} from './apps/agent-host/HomeMemoryFile.mjs';",
      "import {runRememberedHomeEpisode} from './apps/agent-host/HomeMemory.js';",
      "const config = JSON.parse(process.argv[2]);",
      "const memory = await loadHomeMemory(process.argv[1], config);",
      "let observations = 0, writes = 0, hints;",
      "const result = await runRememberedHomeEpisode(memory,'find-cup',{objective:'Find it again',",
      "observe:() => ({revision:++observations,objects:[],actions:[],exploration:{here:'Office'}}),",
      "decide:ctx => {hints = ctx.memory; return {done:true};},act:() => {writes++;}, verify:() => ({passed:false})});",
      "console.log(JSON.stringify({code:result.code,observations,writes,hints}));"
    ].join('\n');
    const restarted = JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',test,root,JSON.stringify(cfg)],{encoding:'utf8'}));
    expect(restarted).toMatchObject({code:'GOAL_UNVERIFIED',observations:1,writes:0,
      hints:{seen:[{label:'Cup',landmark:'Kitchen',episode:1}],completed:[{goal:'find-cup',episode:1}]}});
    const other = await loadHomeMemory(root,{...cfg,actorId:'bob'});
    const otherWorld = await loadHomeMemory(root,{...cfg,worldId:'other'});
    expect(other.snapshot().seen).toEqual([]);
    expect(otherWorld.snapshot().completed).toEqual([]);
    await saveHomeMemory(root,other);
    expect((await readdir(root)).length).toBe(2);
    expect((await loadHomeMemory(root,cfg)).snapshot()).toEqual(memory.snapshot());
  });
  it('does not persist text or turn a historic handle into an offered action', async () => {
    const memory = make();
    await play(memory,episode());
    const act = vi.fn();
    const result = await play(memory,episode({observe:() => ({revision:1,objects:[],actions:[{id:'fresh',label:'Edit',input:'text'}]}),
      decide:() => ({actionId:'old-navigation'}),act,verify:() => ({passed:false})}));
    expect(result.code).toBe('INVALID_DECISION');
    expect(act).not.toHaveBeenCalled();
    expect(memory.snapshot().completed[0].episode).toBe(1);
  });
  it('cannot persist policy self-reports, caller-mutated history, or late unconfirmed writes', async () => {
    const memory = make();
    await play(memory,episode({decide:ctx => {ctx.memory.completed.push({goal:'fake'});return {done:true};}}));
    expect(memory.snapshot().completed).toEqual([]);
    let finish;
    const controller = new AbortController();
    const run = play(memory,episode({signal:controller.signal,act:() => new Promise(resolve => {finish=resolve;controller.abort();})}));
    expect((await run).code).toBe('ACTION_OUTCOME_UNKNOWN');
    finish({status:'applied'});
    await Promise.resolve();
    expect(memory.snapshot().visited.map(r=>r.label)).toEqual(['Kitchen']);
  });
  it('strictly validates versions, scopes, keys, controlled labels, count and integrity of records', async () => {
    const m = make(); await play(m,episode()); const s = m.snapshot();
    for (const bad of [{...s,version:2},{...s,token:'no'}, {...s,actorId:'other'}, {...s,worldId:'other'},
      {...s,episode:0},{...s,seen:[{...s.seen[0],handle:'no'}]}, {...s,seen:[{...s.seen[0],label:'not public'}]},
      {...s,seen:[{...s.seen[0],landmark:'unknown'}]}, {...s,seen:[...s.seen,...s.seen]}, {...s,visited:Array(17).fill(s.visited[0])},
      {...s,completed:[{...s.completed[0],steps:-1}]}]) expect(() => createHomeMemory(cfg,bad)).toThrow('HOME_MEMORY_INVALID');
    for (const label of ['', ' ', ' Cup', 'Cup ', 'Cu\np', 'x'.repeat(81)]) {
      expect(() => createHomeMemory({...cfg,labels:[label]})).toThrow('HOME_MEMORY_INVALID');
    }
    expect(createHomeMemory(cfg,s).snapshot()).toEqual(s);
    expect(() => createHomeMemory({...cfg,actorId:'../other'})).toThrow();
    // A corrupt snapshot must not silently be replaced by an empty, writable actor.
    const root = await directory();await saveHomeMemory(root,m);
    const name = join(root,(await readdir(root))[0]); await writeFile(name,Buffer.alloc(128*1024+1));
    await expect(loadHomeMemory(root,cfg)).rejects.toThrow('HOME_MEMORY_TOO_LARGE');
    await writeFile(name,'not JSON');
    await expect(loadHomeMemory(root,cfg)).rejects.toThrow();
    expect(await readFile(name,'utf8')).toBe('not JSON');
    await expect(saveHomeMemory(root,{snapshot:()=>s})).rejects.toThrow('HOME_MEMORY_INVALID');
  });
  it('reopens v1 files under the existing hash path and rejects non-file or malformed UTF-8 stores', async () => {
    const root = await directory(), memory = make();
    await play(memory,episode());
    const name = 'home-memory-'+createHash('sha256').update(JSON.stringify([cfg.worldId,cfg.actorId])).digest('hex')+'.json';
    const path = join(root,name);
    const body = JSON.stringify(memory.snapshot());
    await writeFile(path,body.padEnd(128*1024,' '));
    expect((await loadHomeMemory(root,cfg)).snapshot()).toEqual(memory.snapshot());
    await saveHomeMemory(root,memory);
    expect(await readdir(root)).toEqual([name]);
    expect(await readFile(path,'utf8')).toBe(body);
    // Reject corrupt bytes without replacing the persisted snapshot.
    await writeFile(path,Buffer.from([0xff]));
    await expect(loadHomeMemory(root,cfg)).rejects.toThrow();
    expect(await readFile(path)).toEqual(Buffer.from([0xff]));
    await rm(path); await mkdir(path);
    await expect(loadHomeMemory(root,cfg)).rejects.toThrow('OWNER_SNAPSHOT_NOT_FILE');
  });
  it('evicts the oldest records deterministically, preserves fresh names and prevents overlapping episodes', async () => {
    const names = Array.from({length:40},(_,i)=>'Cup '+i);
    const m = createHomeMemory({...cfg,labels:names});
    let release;
    const run = play(m,episode({observe:() => ({revision:1,actions:[],objects:names.map(label=>({label}))}),
      decide:() => new Promise(r=>{release=r;})}));
    await vi.waitFor(()=>expect(release).toBeTypeOf('function'));
    await expect(play(m,episode())).rejects.toThrow('HOME_MEMORY_BUSY');
    release({done:true});await run;
    expect(m.snapshot().seen.map(r=>r.label)).toEqual(names.slice(-32));
  });
  it('supplies historical hints to the actual opt-in model request, without private judge fields or arbitrary stored text', async () => {
    const m = make(); await play(m,episode());
    const request = vi.fn(async (_url, options) => {
      const {messages} = JSON.parse(options.body);
      expect(messages[0].content).toContain('historical hints');
      const input = JSON.parse(messages[1].content);
      expect(input.memory.completed).toEqual([{goal:'find-cup',episode:1,steps:1}]);
      expect(input.memory).not.toHaveProperty('actorId');
      expect(JSON.stringify(input.memory)).not.toMatch(/private judge|opaque secret|old-navigation/);
      return new Response(JSON.stringify({choices:[{message:{content:'{"done":true}'}}]}));
    });
    await play(m,episode({decide:createHomeModelPolicy({configuration:{baseUrl:'http://localhost',modelId:'offline',apiKey:'fixture'},request})}));
    expect(request).toHaveBeenCalledTimes(1);
  });
});
