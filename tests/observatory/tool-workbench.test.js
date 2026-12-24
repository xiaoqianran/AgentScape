import { describe, expect, it, vi } from 'vitest';
import { ToolWorkbenchController } from '../../apps/observatory/ui/workbench/ToolWorkbench.js';

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

function workbench() {
  const buttonCaption = {};
  const refs = Object.fromEntries(['tools-tab', 'tool-name', 'tool-description', 'tool-required', 'tool-args',
    'tool-error', 'tool-invoke', 'tool-outcome', 'tool-result', 'tool-history'].map(key => [key, { dataset: {} }]));
  refs['tool-invoke'].classList = { toggle: vi.fn() };
  refs['tool-invoke'].querySelector = () => buttonCaption;
  const shell = { root: { classList: { toggle: vi.fn() }, querySelector: () => null }, refs, setRightTab: vi.fn() };
  const controller = new ToolWorkbenchController(shell);
  controller.renderToolList = vi.fn();
  return { controller, refs, buttonCaption };
}

const oldContext = { labId: 'agent', scenarioId: 'bounds' };
const newContext = { labId: 'agent', scenarioId: 'ray' };
const definitions = [{ name: 'getBounds' }, { name: 'raycast' }];

describe('Observatory tool invocation ownership', () => {
  it('does not re-enable invocation when selecting another tool, and attributes late completion to its old context', async () => {
    const { controller, refs, buttonCaption } = workbench();
    const old = deferred(), fresh = deferred();
    const invokeOld = vi.fn(() => old.promise), invokeFresh = vi.fn(() => fresh.promise);
    controller.configureToolWorkbench(definitions, invokeOld, 'getBounds', oldContext);
    refs['tool-args'].value = '{"id":"table"}';
    const first = controller.invokeSelectedTool();
    controller.selectTool('raycast');
    expect(refs['tool-invoke'].disabled).toBe(true);
    await controller.invokeSelectedTool();
    expect(invokeOld).toHaveBeenCalledExactlyOnceWith('getBounds', { id: 'table' });
    controller.configureToolWorkbench(definitions, invokeFresh, 'raycast', newContext);
    const second = controller.invokeSelectedTool();
    old.resolve({ result: { id: 'table' }, policy: { outcome: { state: 'verified', verified: true } }, elapsedMs: 5 });
    await first;
    expect(controller.toolHistory[0]).toMatchObject({ name: 'getBounds', context: oldContext, tone: 'pass' });
    expect(refs['tool-outcome'].textContent).toBe('等待调用');
    expect(refs['tool-invoke'].disabled).toBe(true);
    expect(buttonCaption.textContent).toBe('正在调用…');
    fresh.resolve({ result: [{ id: 'near' }], policy: { outcome: { state: 'accepted', verified: false } }, elapsedMs: 3 });
    await second;
    expect(controller.toolHistory[0]).toMatchObject({ name: 'raycast', context: newContext, tone: 'warn' });
    expect(refs['tool-outcome'].textContent).toContain('raycast · accepted');
    expect(refs['tool-outcome'].dataset.tone).toBe('warn');
    expect(refs['tool-result'].textContent).toContain('near');
    expect(refs['tool-invoke'].disabled).toBe(false);
  });

  it('renders failed resolved policy and thrown errors with a failure tone, never a success badge', async () => {
    const { controller, refs } = workbench();
    controller.configureToolWorkbench(definitions, async () => ({ result: { ok: false }, policy: { outcome: { state: 'failed', verified: false } } }), 'getBounds', oldContext);
    await controller.invokeSelectedTool();
    expect(refs['tool-outcome'].dataset.tone).toBe('fail');
    expect(controller.toolHistory[0].tone).toBe('fail');
    controller.configureToolWorkbench(definitions, async () => { throw Object.assign(new Error('scene changed'), { code: 'SCENARIO_CHANGED' }); }, 'raycast', newContext);
    await controller.invokeSelectedTool();
    expect(JSON.parse(refs['tool-result'].textContent)).toEqual({ error: 'scene changed', code: 'SCENARIO_CHANGED' });
    expect(refs['tool-invoke'].disabled).toBe(false);
  });
});
