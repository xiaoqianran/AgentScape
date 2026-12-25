import { expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { dispatchWorldOperation, listWorldOperations } from '../../application/scene/WorldOperationProtocol.js';

const request = (operation, params = {}, context = {}) => ({ version: 1, operation, params, ...context });

it('only advertises operations whose underlying tool is available and rejects invalid envelopes before dispatch', async () => {
  expect(listWorldOperations(tool => tool === 'scene_observe').map(x => x.name)).toEqual(['object.inspect', 'query.objects']);
  const invoke = vi.fn();
  for (const [input, code] of [
    [{ ...request('world.list'), version: 2 }, 'INVALID_ARGUMENTS'],
    [request('constructor'), 'UNKNOWN_OPERATION'],
    [request('query.objects', { limit: 0 }), 'INVALID_ARGUMENTS'],
    [request('world.status'), 'WORLD_SESSION_REQUIRED'],
    [request('world.list', {}, { requestId: randomUUID() }), 'REQUEST_ID_UNSUPPORTED'],
    [request('object.remove', { id: 'cup' }), 'REQUEST_ID_REQUIRED'],
    [request('query.objects', {}, { expectedRevision: 0 }), 'EXPECTED_REVISION_UNSUPPORTED'],
    [request('query.objects', { worldSessionId: randomUUID() }), 'INVALID_ARGUMENTS'],
    [request('scene.batch', { operations: [{type:'remove',id:'cup'}], atomic:true }, {requestId:randomUUID()}), 'INVALID_ARGUMENTS'],
    [request('history.undo'), 'REQUEST_ID_REQUIRED'],
    [request('simulation.step', { steps: 1 }, { requestId: randomUUID() }), 'WORLD_SESSION_REQUIRED'],
    [request('simulation.step', { steps: 1 }, { worldSessionId: randomUUID() }), 'REQUEST_ID_REQUIRED'],
    [request('simulation.step', { steps: 0 }), 'INVALID_ARGUMENTS'],
    [request('simulation.step', { steps: 1.5 }), 'INVALID_ARGUMENTS'],
    [request('simulation.step', { steps: 601 }), 'INVALID_ARGUMENTS'],
    [request('simulation.step', { steps: 1, operation: 'status' }), 'INVALID_ARGUMENTS'],
    [request('asset.inspect', {assetId:'asset',includeSource:true}), 'INVALID_ARGUMENTS']
  ]) expect(await dispatchWorldOperation(input, invoke)).toMatchObject({ ok: false, error: { code } });
  expect(invoke).not.toHaveBeenCalled();
});

it('preserves legacy world.create while advertising optional replay identity', async () => {
  expect(listWorldOperations().find(item => item.name === 'world.create')).toMatchObject({
    requestId: 'unsupported', supportsOptionalRequestId: true
  });
  const receipt = { worldSessionId: randomUUID() };
  const invoke = vi.fn(() => receipt);
  const requestId = randomUUID();
  expect(await dispatchWorldOperation(request('world.create'), invoke)).toMatchObject({ ok: true, data: receipt });
  expect(invoke).toHaveBeenLastCalledWith('session_create', {});
  expect(await dispatchWorldOperation(request('world.create', {}, { requestId }), invoke)).toMatchObject({ ok: true, data: receipt, requestId });
  expect(invoke).toHaveBeenLastCalledWith('session_create', { requestId });
});

it('reports actual fixed ticks, including a partial advance, without inventing verification', async () => {
  const input = request('simulation.step', { steps: 5 }, { worldSessionId: randomUUID(), requestId: randomUUID() });
  const receipt = { schema: 'agentscape.scene-result', operation: 'npc.step', status: 'succeeded', value: { advanced: 2 } };
  const invoke = vi.fn(() => receipt);
  expect(await dispatchWorldOperation(input, invoke)).toMatchObject({ ok: true, data: receipt });
  expect(invoke).toHaveBeenCalledExactlyOnceWith('scene_npc', {
    worldSessionId: input.worldSessionId, requestId: input.requestId, request: { operation: 'step', steps: 5 }
  });
  for (const invalid of [undefined, -1, 1.5, 6]) {
    expect(await dispatchWorldOperation(input, () => ({ ...receipt, value: { advanced: invalid } })))
      .toMatchObject({ ok: false, error: { code: 'INVALID_OPERATION_RESULT' } });
  }
});

it('never interprets acceptance, rollback, cancellation or a skill error as a completed edit', async () => {
  const input = request('object.remove', { id: 'test' }, { requestId: randomUUID() });
  for (const [body, code] of [
    [{ status: 'accepted' }, 'INVALID_OPERATION_RESULT'],
    [{ status: 'cancelled' }, 'ACTION_CANCELLED'],
    [{ committed: false, rolledBack: true, reason: 'BATCH_NOT_COMMITTED' }, 'BATCH_NOT_COMMITTED'],
    [{ success: false, error: { code: 'invalid_input' } }, 'INVALID_ARGUMENTS']
  ]) expect(await dispatchWorldOperation(input, () => body)).toMatchObject({ ok: false, requestId: input.requestId, error: { code } });
  const hidden = await dispatchWorldOperation(input, () => { throw new Error('internal user file path'); });
  expect(hidden.error).toEqual({ code: 'RUNTIME_ERROR' });
  expect(JSON.stringify(hidden)).not.toContain('internal user');
});

it('requires a running job receipt, never a verification claim, at interaction admission', async () => {
  const input = request('scene.interact', {interaction:{action:'open', actor:'agent_01', target:'cabinet_01'}},
    {requestId:randomUUID(), expectedRevision:0});
  for (const body of [{}, {status:'succeeded'}, {id:'job_123', status:'running', verification:{status:'verified'}}])
    expect(await dispatchWorldOperation(input, () => body)).toMatchObject({ok:false, error:{code:'INVALID_OPERATION_RESULT'}});
});

it('reads failed and cancelled job outcomes without treating them as request failures', async () => {
  const jobId='job_1234';
  const input=request('task.status',{jobId});
  for (const status of ['failed','cancelled','quarantined']) {
    const result={schema:'agentscape.scene-result',status,verification:{status:'unverified'},
      diagnostics:[{code:'ACTION_CANCELLED'}]};
    expect(await dispatchWorldOperation(input,()=>({id:jobId,status,result})))
      .toMatchObject({ok:true,data:{status,result},verification:{status:'unverified'}});
    expect(await dispatchWorldOperation(request('task.cancel',{jobId}),()=>({id:jobId,status,cancellationRequested:true})))
      .toMatchObject({ok:true,data:{status,cancellationRequested:true}});
  }
  expect(await dispatchWorldOperation(input,()=>({state:'failed',code:'SESSION_NOT_FOUND'})))
    .toMatchObject({ok:false,error:{code:'SESSION_NOT_FOUND'}});
  expect(await dispatchWorldOperation(input,()=>({id:'job_other',status:'succeeded',result:null})))
    .toMatchObject({ok:false,error:{code:'INVALID_OPERATION_RESULT'}});
});

it('reuses owner-scoped headless execution, real scene revision, bounded replay, failures and verification evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'world-operation-'));
  const tokens = ['owner', 'other'].map(identity => ({ identity, token: randomBytes(32).toString('hex') }));
  const server = await startServer({ root, dataRoot: join(root, 'data'), tokens, port: 0 });
  const clients = [];
  async function connect(token) {
    const client = new Client({ name: 'world-operation-test', version: '1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } }
    }));
    return async input => dispatchWorldOperation(input, async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      return JSON.parse(result.content[0].text);
    });
  }
  try {
    const run = await connect(tokens[0].token), other = await connect(tokens[1].token);
    const created = await run(request('world.create'));
    expect(created.ok).toBe(true);
    const context = { worldSessionId: created.data.worldSessionId };
    expect((await other(request('world.list'))).data.sessions).toEqual([]);
    expect(await other(request('world.status', {}, context))).toMatchObject({ ok: false, error: { code: 'SESSION_NOT_FOUND' } });
    const initial = await run(request('query.objects', { limit: 1 }, context));
    expect(initial).toMatchObject({ ok: true, data: { objects: [expect.any(Object)] } });
    const write = { ...context, requestId: randomUUID(), expectedRevision: initial.revision };
    const create = request('object.create', { id: 'protocolCup', asset: 'builtin://cup', position: [4, 1, 4] }, write);
    const added = await run(create);
    expect(added).toMatchObject({ ok: true, mutation: 'committed', verification: { status: 'not-requested' } });
    expect(added.revision).toBeGreaterThan(initial.revision);
    expect(await run(create)).toEqual(added);
    expect(await run(request('object.remove', { id: 'protocolCup' }, write))).toMatchObject({ ok: false, error: { code: 'IDEMPOTENCY_CONFLICT' } });
    expect(await run(request('object.remove', { id: 'protocolCup' }, { ...write, requestId: randomUUID() }))).toMatchObject({ ok: false, error: { code: 'REVISION_CONFLICT' } });
    const duplicate = await run(request('object.create', create.params, { ...context, requestId: randomUUID() }));
    expect(duplicate).toMatchObject({ ok: false, mutation: 'none', revision: added.revision, error: { code: 'DUPLICATE_ID' } });
    const moved = await run(request('object.setTransform', { id: 'protocolCup', transform: { position: [6, 1, 6] } },
      { ...context, requestId: randomUUID(), expectedRevision: added.revision }));
    expect(moved).toMatchObject({ ok: true, mutation: 'committed' });
    const page = await run(request('query.objects', {}, context));
    expect(page.data.objects.find(object => object.id === 'protocolCup').transform.position).toEqual([6, 1, 6]);
    expect(await run(request('object.inspect', { id: 'protocolCup' }, context))).toMatchObject({ ok: true });
    const saved = await run(request('world.save', {}, context));
    expect(saved).toMatchObject({ ok: true, data: { saveId: expect.any(String) } });
    const restore = request('world.restore', { saveId: saved.data.saveId }, { requestId: randomUUID() });
    const restored = await run(restore);
    expect(restored.ok).toBe(true);
    expect(restored.data.worldSessionId).not.toBe(context.worldSessionId);
    expect((await run(restore)).data.worldSessionId).toBe(restored.data.worldSessionId);
    expect((await other(restore)).ok).toBe(false);
    const copy = { worldSessionId: restored.data.worldSessionId };
    expect((await run(request('object.inspect', { id: 'protocolCup' }, copy))).ok).toBe(true);
    expect((await run(request('world.close', {}, copy))).ok).toBe(true);
    const bundle = await run(request('scene.save', { format: 'inline' }, context));
    expect(bundle).toMatchObject({ ok: true, data: { value: { project: { objects: expect.any(Array) } } } });
    const archived = await run(request('scene.save', { format: 'world-file' }, context));
    expect(archived).toMatchObject({ ok: true, data: { value: { fileId: expect.any(String), bytes: expect.any(Number) } } });

    const interaction = request('scene.interact', { interaction: { action: 'open', actor: 'agent_01', target: 'cabinet_01' } },
      { ...context, requestId: randomUUID() });
    const accepted = await run(interaction);
    expect(accepted).toMatchObject({ ok: true, data: { id: expect.stringMatching(/^job_/) } });
    expect(accepted.verification).toBeUndefined();
    expect((await run(interaction)).data.id).toBe(accepted.data.id);
    const job = { jobId: accepted.data.id };
    let outcome;
    for (let i = 0; i < 200; i++) {
      outcome = await run(request('task.status', job, context));
      if (outcome.data?.status !== 'running') break;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    expect(outcome).toMatchObject({ ok: true, data: { status: 'succeeded' }, verification: { status: 'verified' } });
    expect((await run(request('task.cancel', job, context))).data.status).toBe('succeeded');
    expect(await run(request('task.status', { jobId: 'job_000' }, context))).toMatchObject({ ok: false, error: { code: 'JOB_NOT_FOUND' } });
    const rejectedAction = await run(request('scene.interact', {interaction:{action:'navigate',actor:'missingActor',position:[0,0,0]}},
      {...context,requestId:randomUUID()}));
    expect(rejectedAction).toMatchObject({ok:true,data:{id:expect.stringMatching(/^job_/)}});
    const rejectedJob={jobId:rejectedAction.data.id};
    let failedJob;
    for(let i=0;i<200;i++){
      failedJob=await run(request('task.status',rejectedJob,context));
      if(failedJob.data?.status!=='running')break;
      await new Promise(resolve=>setTimeout(resolve,5));
    }
    expect(failedJob).toMatchObject({ok:true,data:{status:'failed'}});
    expect(failedJob.verification?.status).not.toBe('verified');
    expect(await run(request('task.cancel',rejectedJob,context))).toMatchObject({ok:true,data:{status:'failed',cancellationRequested:false}});
    expect(await other(request('task.status',rejectedJob,context))).toMatchObject({ok:false,error:{code:'SESSION_NOT_FOUND'}});
    expect(await run(request('object.remove', { id: 'protocolCup' }, { ...context, requestId: randomUUID() }))).toMatchObject({ ok: true });
    expect(await run(request('object.inspect', { id: 'protocolCup' }, context))).toMatchObject({ ok: false, error: { code: 'OBJECT_NOT_FOUND' } });
    const beforeBatch = await run(request('query.objects', {}, context));
    const batchContext = {...context, requestId:randomUUID(),expectedRevision:beforeBatch.revision};
    const batch = request('scene.batch',{operations:[
      {type:'add',model:{id:'batchCup',asset:'builtin://cup',position:[6,1,6]}},
      {type:'add',model:{id:'batchCup',asset:'builtin://cup'}},
      {type:'remove',id:'cup_01'}
    ]},batchContext);
    expect(await other(batch)).toMatchObject({ok:false,error:{code:'SESSION_NOT_FOUND'}});
    const partial = await run(batch);
    expect(partial).toMatchObject({ok:false,mutation:'partial',data:{appliedCount:1,failedIndex:1,
      value:{applied:[expect.any(Object)],failed:{index:1},notRun:[2]}},error:{code:'DUPLICATE_ID'}});
    expect(partial.revision).toBeGreaterThan(beforeBatch.revision);
    expect(await run(batch)).toEqual(partial);
    expect(await run(request('object.inspect',{id:'cup_01'},context))).toMatchObject({ok:true});
    const history = await run(request('history.status',{},context));
    expect(history).toMatchObject({ok:true,revision:partial.revision});
    expect(await other(request('history.status',{},context))).toMatchObject({ok:false,error:{code:'SESSION_NOT_FOUND'}});
    expect(await run(request('history.undo',{}, {...batchContext,requestId:randomUUID()}))).toMatchObject({ok:false,error:{code:'REVISION_CONFLICT'}});
    const undo = request('history.undo',{}, {...context, requestId:randomUUID(),expectedRevision:partial.revision});
    const undone = await run(undo);
    expect(undone).toMatchObject({ok:true,data:{value:{applied:true}}});
    expect(undone.revision).toBeGreaterThan(partial.revision);
    expect(await run(undo)).toEqual(undone);
    expect(await run(request('object.inspect',{id:'batchCup'},context))).toMatchObject({ok:false,error:{code:'OBJECT_NOT_FOUND'}});
    const redo = await run(request('history.redo',{}, {...context,requestId:randomUUID(),expectedRevision:undone.revision}));
    expect(redo).toMatchObject({ok:true,data:{value:{applied:true}}});
    expect(redo.revision).toBeGreaterThan(undone.revision);
    const criteria = [{id:'batch',kind:'object-exists',targetId:'batchCup'}];
    expect(await run(request('scene.verify',{criteria},context))).toMatchObject({ok:true,verification:{status:'verified',evidence:{status:'world-accepted'}}});
    expect(await run(request('scene.verify',{criteria:[{...criteria[0],targetId:'missing'}]},context)))
      .toMatchObject({ok:true,verification:{status:'unverified',evidence:{status:'world-incomplete'}}});
    expect(await run(request('asset.list'))).toMatchObject({ok:true,data:{assets:[],total:0}});
    expect(await run(request('asset.inspect',{assetId:'missing'}))).toMatchObject({ok:false});
    expect(await run(request('world.close', {}, context))).toMatchObject({ ok: true, data: { state: 'closed' } });
    expect((await run(request('world.list'))).data.sessions).toEqual([]);
  } finally {
    await Promise.all(clients.map(client => client.close()));
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60000);

it('projects commerce reads and writes from the same owner command schema', async () => {
  const specs=listWorldOperations(tool=>tool==='scene_commerce');
  expect(specs.map(s=>s.name)).toEqual(['commerce.status','commerce.mutate']);
  expect(specs[0]).toMatchObject({mode:'read',requestId:'unsupported',worldSessionId:'required'});
  expect(specs[1]).toMatchObject({mode:'commerce',requestId:'required',worldSessionId:'required',supportsExpectedRevision:true});
  const worldSessionId=randomUUID(),requestId=randomUUID(),context={worldSessionId,requestId,expectedRevision:2};
  const payload={operation:'create',orderId:'order',customerId:'guest',destinationId:'table',productId:'tea'};
  const result={schema:'agentscape.scene-result',operation:'commerce.create',status:'succeeded',value:{status:'pending'}};
  const invoke=vi.fn(()=>result);
  expect(await dispatchWorldOperation(request('commerce.mutate',payload,context),invoke)).toMatchObject({ok:true,data:result});
  expect(invoke).toHaveBeenCalledExactlyOnceWith('scene_commerce',{request:payload,...context});
  for(const [input,code] of [
    [request('commerce.status',{operation:'setup'},{worldSessionId}),'INVALID_ARGUMENTS'],
    [request('commerce.status',{},context),'REQUEST_ID_UNSUPPORTED'],
    [request('commerce.mutate',{operation:'status'},context),'INVALID_ARGUMENTS'],
    [request('commerce.mutate',payload,{worldSessionId}),'REQUEST_ID_REQUIRED'],
    [request('commerce.mutate',payload,{requestId}),'WORLD_SESSION_REQUIRED']
  ]) expect(await dispatchWorldOperation(input,invoke)).toMatchObject({ok:false,error:{code}});
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(await dispatchWorldOperation(request('commerce.mutate',payload,context),()=>({...result,operation:'commerce.status'})))
    .toMatchObject({ok:false,error:{code:'INVALID_OPERATION_RESULT'}});
});
