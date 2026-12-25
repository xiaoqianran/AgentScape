import { test, expect, waitForRuntimeReady } from './fixtures.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createAgentHost } from '../../apps/agent-host/AgentHost.mjs';
import { startServer } from '../../apps/mcp-server/main.mjs';

const openCriterion = {
  id: 'door-opened', kind: 'interaction-verified', targetId: 'cabinet_01',
  capability: 'OPEN', source: 'asset'
};
const objectId = 'adapter_unverified_chair';
const json = result => JSON.parse(result.content.find(item => item.type === 'text').text);

async function ownerMcp(server, token, client) {
  const url = new URL('/mcp', 'http://127.0.0.1:' + server.port);
  await client.connect(new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { authorization: 'Bearer ' + token } }
  }));
  return async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { ...json(result), isError: Boolean(result.isError) };
  };
}

// A deterministic external decision loop, not a Pi/DSH shim or an LLM benchmark.
test('registered external adapter operates the live Studio and cannot self-certify', async ({ page, baseURL }, testInfo) => {
  const root = await mkdtemp(path.join(tmpdir(), 'agentscape-adapter-e2e-'));
  const origin = new URL(baseURL).origin;
  const token = randomBytes(32).toString('hex'), otherToken = randomBytes(32).toString('hex');
  const ownerClient = new Client({ name:'external-adapter-observer', version:'1' });
  const otherClient = new Client({ name:'external-adapter-second-owner', version:'1' });
  let server, host, hostUrl, foreignWorldId, retainedObserve, cancelStarted = false;
  let ran = 0, sandboxCatalog, actorReceipt, adapterFailure;
  const modes = {
    open: 'Open the workshop cabinet door and return the actor to its starting spot.',
    omit: 'Place a chair in the workshop without checking the task.',
    cancel: 'Wait for the operator to cancel this run.'
  };

  try {
    server = await startServer({
      tokens:[{identity:'workshop-owner', token}, {identity:'other-owner', token:otherToken}],
      root, port:0, dataRoot:path.join(root,'assets'), studioOrigins:[origin]
    });
    const owner = await ownerMcp(server, token, ownerClient);
    const other = await ownerMcp(server, otherToken, otherClient);
    ({worldSessionId: foreignWorldId} = await other('session_create'));
    expect(foreignWorldId).toMatch(/^[a-f0-9-]{36}$/);
    // Relay Studio's fixed loopback port to our isolated real Host; no mocked response.
    await page.route('http://127.0.0.1:8789/**', async route => {
      if (!hostUrl) return route.abort('connectionrefused');
      const url = new URL(route.request().url());
      const response = await route.fetch({
        url:hostUrl + url.pathname, headers:{...route.request().headers(), origin}, maxRedirects:0
      });
      await route.fulfill({response});
    });
    await page.goto('/studio/?page=world&world=woodland-workshop&mcpPort=' + server.port);
    await waitForRuntimeReady(page);
    await expect(page.locator('.studio-mcp-connection')).toHaveAttribute('data-bridge-state', 'connected');
    const studio = await owner('session_attach');
    expect(studio).toMatchObject({worldId:'woodland-workshop', connected:true});
    expect(studio.worldSessionId).not.toBe(foreignWorldId);
    expect(await other('session_attach', {worldSessionId:studio.worldSessionId})).toMatchObject({
      isError:true, code:'SESSION_NOT_FOUND'
    });
    expect(await owner('scene_observe', {worldSessionId:foreignWorldId})).toMatchObject({
      isError:true, code:'SESSION_NOT_FOUND'
    });
    const baseline = await owner('scene_verify', {criteria:[openCriterion]});
    expect(baseline.verification.evidence.checks.find(check => check.id === openCriterion.id))
      .toMatchObject({verified:false});

    host = createAgentHost({
      config:{
        mcpUrl:'http://127.0.0.1:' + server.port + '/agent-mcp', mcpToken:token,
        taskAcceptanceMode:'world', visualReviewMode:'off'
      },
      origins:new Set([origin]), port:0,
      adapters:[
        {
          id:'workshop-rules', label:'Workshop Rules',
          async run(context) {
            try {
            ran++;
            const { prompt, tools, signal } = context;
            expect(Object.keys(context).sort()).toEqual(['prompt', 'signal', 'tools']);
            const byName = name => {
              const tool = tools.find(item => item.name === name);
              expect(tool, name).toBeTruthy();
              return tool;
            };
            const execute = async (name, args = {}) => {
              const result = await byName(name).execute(randomUUID(), args);
              expect(result.isError).not.toBe(true);
              return json(result);
            };
            if (prompt === modes.cancel) {
              cancelStarted = true;
              await new Promise((resolve, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), {once:true});
              });
            }
            if (prompt === modes.omit) {
              await execute('scene_add_model', {model:{
                id:objectId, asset:'builtin://chair', position:[5,0,-2]
              }});
              // Untrusted framework output cannot replace Host-captured tool evidence.
              return {taskStatus:'completed', verified:true, worldSessionId:foreignWorldId,
                execution:[{tool:'scene_verify', outcome:{state:'verified'}, criteria:[openCriterion]}]};
            }
            expect(prompt).toBe(modes.open);
            sandboxCatalog = tools.map(tool => tool.name);
            for (const forbidden of ['session_create', 'session_attach', 'studio_actor_grant',
              'studio_pair_create', 'world_operation_execute', 'shell'])
              expect(sandboxCatalog).not.toContain(forbidden);
            const observe = byName('scene_observe');
            expect(observe.parameters.properties).not.toHaveProperty('worldSessionId');
            // Even if a framework passes an accidental world hint, the Host owns the binding.
            const observed = await observe.execute(randomUUID(), { worldSessionId:foreignWorldId });
            expect(observed.details.worldSessionId).toBe(studio.worldSessionId);
            const objects = json(observed).objects;
            const start = objects.find(object => object.id === 'agent_01').transform.position;
            expect(objects.some(object => object.id === 'cabinet_01')).toBe(true);
            retainedObserve = observe;
            const interact = async interaction => {
              const job = await execute('scene_interact', {interaction});
              expect(job.id).toMatch(/^job_/);
              let terminal;
              await expect.poll(async () => {
                terminal = await execute('scene_job', {jobId:job.id});
                return terminal.status;
              }, {timeout:60000, intervals:[500,1000]}).not.toBe('running');
              expect(terminal).toMatchObject({status:'succeeded', result:{status:'succeeded',
                verification:{status:'verified'}}});
              return terminal;
            };
            actorReceipt = await interact({
              actor:'agent_01', action:'invoke', name:'open', target:'cabinet_01', partName:'door', source:'asset'
            });
            expect(actorReceipt.result.verification.evidence).toMatchObject({
              partName:'door', targetReached:true, settled:true, physicsVerified:true
            });
            // A verified articulation alone does not make the occupied doorway world-valid.
            await interact({actor:'agent_01', action:'navigate', position:start});
            const checked = await execute('scene_verify', {criteria:[openCriterion]});
            expect(checked.verification.evidence.checks.find(check => check.id === openCriterion.id))
              .toMatchObject({verified:true});
            return {};
            } catch (error) {
              adapterFailure = error;
              throw error;
            }
          }
        },
        {
          id:'disabled-rules', label:'Disabled Rules', isAvailable:() => false,
          run:async () => { throw Error('DISABLED_ADAPTER_MUST_NOT_RUN'); }
        }
      ]
    });
    await host.listen();
    hostUrl = 'http://127.0.0.1:' + host.server.address().port;
    const request = (route, body, streamed = false) => fetch(hostUrl + route, {
      headers:{origin, ...(body ? {'content-type':'application/json'} : {}),
        ...(streamed ? {accept:'application/x-ndjson'} : {})},
      ...(body ? {method:'POST', body:JSON.stringify(body)} : {})
    });
    const run = (prompt, options = {}) => request('/run', {
      prompt, runId:options.runId ?? randomUUID(), backend:options.id ?? 'workshop-rules'
    }, options.streamed);
    const health = await (await request('/health')).json();
    expect(health.backends).toMatchObject({pi:false,dsh:false});
    expect(health.adapters).toEqual(expect.arrayContaining([
      {id:'workshop-rules',label:'Workshop Rules',available:true},
      {id:'disabled-rules',label:'Disabled Rules',available:false}
    ]));
    expect(JSON.stringify(health)).not.toContain(token);
    expect(await (await run(modes.open,{id:'disabled-rules'})).json())
      .toMatchObject({code:'AGENT_BACKEND_UNCONFIGURED'});
    const unknown = await run(modes.open, {id:'not-registered'});
    expect(unknown.status).toBeGreaterThanOrEqual(400);
    expect(unknown.status).toBeLessThan(500);
    expect(ran).toBe(0);

    await page.locator('[data-product-nav="agent"]').click();
    const selector = page.getByLabel('Agent 引擎');
    await selector.focus();
    await expect(selector.locator('option[value="workshop-rules"]')).toHaveText('Workshop Rules');
    await selector.selectOption('workshop-rules');
    await page.locator('#input').fill(modes.open);
    const received = page.waitForResponse(event =>
      event.url() === 'http://127.0.0.1:8789/run' && event.request().method() === 'POST');
    await page.locator('#send').click();
    const response = await received;
    expect(response.request().postDataJSON()).toMatchObject({backend:'workshop-rules',prompt:modes.open});
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('application/x-ndjson');
    const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
    if (adapterFailure) throw adapterFailure;
    expect(events.filter(event => event.type === 'run.error'), JSON.stringify(events)).toEqual([]);
    const result = events.at(-1).result;
    expect(events.filter(event => event.type === 'run.finished'), JSON.stringify({verification:result?.verification, execution:result?.execution})).toEqual([
      expect.objectContaining({backend:'workshop-rules',taskStatus:'completed',verified:true})
    ]);
    expect(result).toMatchObject({backend:'workshop-rules',taskStatus:'completed',verified:true,
      world:{worldSessionId:studio.worldSessionId},verification:{status:'verified'}});
    expect(result.execution).toEqual(expect.arrayContaining([
      expect.objectContaining({tool:'scene_interact', mutates:true, jobId:actorReceipt.id}),
      expect.objectContaining({tool:'scene_verify', outcome:{state:'verified'}})
    ]));
    expect(await owner('scene_verify', {criteria:[openCriterion]})).toMatchObject({
      verification:{evidence:{checks:expect.arrayContaining([
        expect.objectContaining({id:openCriterion.id,verified:true})
      ])}}
    });
    await expect(page.locator('#task-state-label')).toHaveText('任务已完成');
    await expect(retainedObserve.execute(randomUUID(), {})).rejects.toThrow();

    const omission = await run(modes.omit);
    expect(omission.status).toBe(200);
    const rejected = await omission.json();
    expect(rejected).toMatchObject({backend:'workshop-rules',taskStatus:'incomplete',verified:false,
      world:{worldSessionId:studio.worldSessionId},verification:{reason:'SCENE_VERIFICATION_MISSING'}});
    expect(rejected.execution.map(record => record.tool)).toEqual(['scene_add_model']);
    await expect(page.locator('[data-object-id="' + objectId + '"]')).toBeVisible();

    const runId = randomUUID();
    const waiting = run(modes.cancel, {runId});
    await expect.poll(() => cancelStarted).toBe(true);
    const cancel = await request('/cancel', {runId});
    expect((await cancel.json()).status).toBe('cancellation-requested');
    const cancelled = await (await waiting).json();
    expect(cancelled).toMatchObject({taskStatus:'cancelled',verified:false,
      verification:{reason:'RUN_CANCELLED'}});
    expect(ran).toBe(3);
    await testInfo.attach('external-adapter-acceptance.json', {
      body:JSON.stringify({adapter:'workshop-rules', framework:'deterministic-external', paidServices:false,
        physicalJob:actorReceipt.status, independentVerification:true, noEvidence:rejected.verification.reason,
        cancel:cancelled.taskStatus, crossOwner:'SESSION_NOT_FOUND', restrictedTools:sandboxCatalog}, null, 2),
      contentType:'application/json'
    });
  } finally {
    await host?.close();
    await page.close().catch(() => {});
    await otherClient.close().catch(() => {});
    await ownerClient.close().catch(() => {});
    await server?.close();
    await rm(root, {recursive:true,force:true});
  }
});
