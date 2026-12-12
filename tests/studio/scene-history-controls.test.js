import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindSceneControls } from '../../apps/studio/ui/bindSceneControls.js';

function fixture({ undo = async () => {}, redo = async () => {}, worldSession = null, mutationOwner = null, save = vi.fn() } = {}) {
  const keydown = [];
  const events=new Map();
  const removeWindowListener = vi.fn((name, handler) => {
    if (name !== 'keydown') return;
    const index = keydown.indexOf(handler);
    if (index >= 0) keydown.splice(index, 1);
  });
  vi.stubGlobal('window', {
    addEventListener:(name, handler) => { if (name === 'keydown') keydown.push(handler); },
    removeEventListener:removeWindowListener
  });
  const log = vi.fn();
  const stopHistory = vi.fn(),stopPresentation=vi.fn(),stopLighting=vi.fn();
  const select = vi.fn();
  const binding = bindSceneControls({
    world: {
      mutationOwner,
      events:{ on:(name,fn)=>{
        events.set(name,fn);
        return name==='history.changed'?stopHistory:name==='scene.presentation.changed'?stopPresentation:
          name==='renderer.environment-status'?stopLighting:()=>events.delete(name);
      } },
      history:{ status:()=>({canUndo:true,canRedo:true}), undo:vi.fn(undo), redo:vi.fn(redo), clear:vi.fn() },
      clearObjects:async()=>{}, serialize:()=>({schemaVersion:1,objects:[]}), restore:async()=>{},
      queries:{listObjects:()=>[]}
    },
    editor:{ select, setMode:vi.fn(), duplicateSelected:async()=>{}, deleteSelected:vi.fn() },
    sceneStore:{ save, load:()=>null, clear:vi.fn() },
    worldSession,
    tools:{}, environmentDefinition:{ id:'monument-hall', bootstrap:{} },
    log, setTaskState:vi.fn()
  });
  return { events, keydown, log, binding, stopHistory, stopPresentation,stopLighting,removeWindowListener, select };
}

const press = (handler, { key = 'z', shiftKey = false } = {}) => handler({ preventDefault(){}, ctrlKey:true, shiftKey, key, target:{ matches:() => false } });

afterEach(() => vi.unstubAllGlobals());

describe('Studio history controls', () => {
  it('keeps newer edits pending and exposes failed, recovered and forked saves',()=>{
    const autosave={editVersion:2,savedVersion:1};
    const {events,binding}=fixture({worldSession:{autosave}});
    const check=(event,label)=>{
      events.get(event)();
      expect(binding.snapshot().saveFeedback).toBe(label);
    };
    check('scene.autosave.pending','待保存');
    check('scene.autosaved','待保存');
    check('scene.autosave.failed','本机保存失败');
    check('scene.autosave.retry-exhausted','保存失败，请导出备份');
    autosave.savedVersion=2;
    check('scene.autosaved','已保存到本机');
    autosave.lastReceipt={status:'conflict-copy-saved'};
    check('scene.autosaved','已保存到副本');
    binding.dispose();
    expect(events.has('scene.autosaved')).toBe(false);
  });
  it('reports a failed undo from the scene command controller', async () => {
    const f = fixture({ undo:async () => { throw new Error('restore failed'); } });
    await f.binding.undo();
    expect(f.log).toHaveBeenCalledWith('撤销失败：restore failed', 'error');
  });

  it('reports a failed redo from the keyboard shortcut', async () => {
    const f = fixture({ redo:async () => { throw new Error('restore failed'); } });
    press(f.keydown[0], { key:'z', shiftKey:true });
    await vi.waitFor(() => expect(f.log).toHaveBeenCalledWith('重做失败：restore failed', 'error'));
  });

  it('stays quiet when undo succeeds', async () => {
    const f = fixture();
    await f.binding.undo();
    expect(f.log).not.toHaveBeenCalled();
  });

  it('delegates product reset semantics to WorldSession when available', async () => {
    const reset=vi.fn(async()=>({status:'world-reset'}));
    const f=fixture({worldSession:{reset,current:{id:'generated-world',bootstrap:{}}}});
    expect(await f.binding.resetWorld()).toMatchObject({status:'confirm-required'});
    expect(await f.binding.resetWorld()).toMatchObject({status:'world-reset'});
    expect(reset).toHaveBeenCalledOnce();
    expect(f.log).toHaveBeenCalledWith('世界已重置 · 0 个对象','result');
  });

  it('releases history and keyboard listeners on dispose', () => {
    const f=fixture();
    expect(f.keydown).toHaveLength(1);
    f.binding.dispose();
    expect(f.stopHistory).toHaveBeenCalledOnce();
    expect(f.stopPresentation).toHaveBeenCalledOnce();
    expect(f.stopLighting).toHaveBeenCalledOnce();
    expect(f.removeWindowListener).toHaveBeenCalledWith('keydown',expect.any(Function));
    expect(f.keydown).toHaveLength(0);
  });
});


it('does not detach the editor selection when undo conflicts with an active drag', async () => {
  const undo = vi.fn();
  const f = fixture({ undo, mutationOwner:'editor' });
  expect(await f.binding.undo()).toBe(false);
  expect(undo).not.toHaveBeenCalled();
  expect(f.select).not.toHaveBeenCalled();
  expect(f.log).toHaveBeenCalledWith(expect.stringContaining('World mutation already in progress'),'error');
  f.binding.dispose();
});

it('rejects imports while a world writer is active without changing selection', async () => {
  const f = fixture({ mutationOwner:'skill:navigateTo' });
  expect(await f.binding.importScene({ text:async () => JSON.stringify({objects:[]}) })).toBeNull();
  expect(f.select).not.toHaveBeenCalled();
  f.binding.dispose();
});

it('reports a live import separately from a failed local save', async () => {
  const f = fixture({save:vi.fn().mockRejectedValue(new Error('quota exceeded'))});
  const scene = {schema:'agentscape.scene', objects:[]};
  expect(await f.binding.importScene({text:async()=>JSON.stringify(scene)})).toEqual(scene);
  expect(f.binding.snapshot().fileStatus).toContain('已导入当前场景，但本机保存失败');
  f.binding.dispose();
});
