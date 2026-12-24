import { describe, expect, it, vi } from 'vitest';
import { CommandHistory } from '../../modules/world/runtime/CommandHistory.js';

describe('CommandHistory', () => {
  it('records, undoes and redoes state snapshots', async () => {
    let state = { value: 2 };
    const apply = vi.fn(async (next) => { state = structuredClone(next); });
    const history = new CommandHistory({ apply });
    history.begin('move', { value: 1 });
    history.commit({ value: 2 }, { source: 'agent' });
    expect(history.canUndo()).toBe(true);
    await history.undo();
    expect(state.value).toBe(1);
    expect(history.canRedo()).toBe(true);
    await history.redo();
    expect(state.value).toBe(2);
  });

  it('does not record a no-op', () => {
    const history = new CommandHistory({ apply: async () => {} });
    history.begin('noop', { value: 1 });
    expect(history.commit({ value: 1 })).toBe(false);
    expect(history.canUndo()).toBe(false);
  });

  it('clears redo history after a new command', async () => {
    const history = new CommandHistory({ apply: async () => {} });
    history.begin('a', { v: 0 }); history.commit({ v: 1 });
    await history.undo();
    history.begin('b', { v: 0 }); history.commit({ v: 2 });
    expect(history.canRedo()).toBe(false);
  });

  it('keeps the command when applying an undo fails', async () => {
    const history = new CommandHistory({ apply: async () => { throw new Error('restore failed'); } });
    history.begin('move', { value: 1 });
    history.commit({ value: 2 });
    expect(history.status()).toMatchObject({ undo: 1, redo: 0 });

    await expect(history.undo()).rejects.toThrow('restore failed');

    expect(history.status()).toMatchObject({ undo: 1, redo: 0 });
  });

  it('refuses to re-enter while a restore is still applying', async () => {
    let release = null;
    const history = new CommandHistory({ apply: () => new Promise((resolve) => { release = resolve; }) });
    history.begin('move', { value: 1 });
    history.commit({ value: 2 });

    const pending = history.undo();
    expect(await history.undo()).toBe(false);
    release();
    await expect(pending).resolves.toMatchObject({ label: 'move' });
    expect(history.status()).toMatchObject({ undo: 0, redo: 1 });
  });
});

describe('history snapshot ownership',()=>{
  it('isolates captured input, event metadata and returned history commands',async()=>{
    const before={v:[1]},after={v:[2]},physicsBefore=[{p:[1]}],physicsAfter=[{p:[2]}],meta={nested:{v:1}};
    const restored=[];
    const history=new CommandHistory({apply:async(state,physics)=>restored.push([state,physics]),events:{emit(type,payload){if(type==='history.recorded')payload.meta.nested.v=99;}}});
    history.begin('edit',before,physicsBefore);history.commit(after,meta,physicsAfter);
    before.v[0]=9;after.v[0]=9;physicsBefore[0].p[0]=9;physicsAfter[0].p[0]=9;meta.nested.v=9;
    const result=await history.undo();
    expect(restored[0]).toEqual([{v:[1]},[{p:[1]}]]);
    expect(result.meta.nested.v).toBe(1);
    result.after.v[0]=100;result.afterPhysics[0].p[0]=100;
    await history.redo();expect(restored[1]).toEqual([{v:[2]},[{p:[2]}]]);
  });
  it('preserves original undo data when a mutating restore fails and is retried',async()=>{
    let attempts=0;
    const history=new CommandHistory({apply:async(state,physics)=>{
      expect(state).toEqual({v:[1]});expect(physics).toEqual([{p:[1]}]);
      state.v[0]=99;physics[0].p[0]=99;
      if(++attempts===1)throw Error('partial restore failed');
    }});
    history.begin('edit',{v:[1]},[{p:[1]}]);history.commit({v:[2]}, {},[{p:[2]}]);
    await expect(history.undo()).rejects.toThrow('partial restore failed');
    expect(history.status()).toMatchObject({undo:1,redo:0});
    await expect(history.undo()).resolves.toMatchObject({label:'edit'});
    expect(history.status()).toMatchObject({undo:0,redo:1});
  });
  it('does not consume a new command when a queued undo outlives its original history',async()=>{
    let run;
    const history=new CommandHistory({apply:vi.fn(),runExclusive:operation=>new Promise(resolve=>{run=()=>resolve(operation());})});
    history.begin('old',{v:0});history.commit({v:1});
    const undo=history.undo();
    history.clear();history.begin('new',{v:1});history.commit({v:2});
    run();expect(await undo).toBe(false);
    expect(history.apply).not.toHaveBeenCalled();expect(history.status()).toMatchObject({undo:1,redo:0});
  });

  it('skips only an unavailable native edit, keeps the prior history and reports no applied mutation',async()=>{
    const history=new CommandHistory({apply:vi.fn()});
    const present=vi.fn(),missing=vi.fn(()=>{throw Object.assign(new Error('absent'),{code:'NATIVE_EDIT_OBJECT_NOT_FOUND'});});
    const meta=id=>({source:'scene-api',id});
    history.recordExternal('scene:editNative',{x:0},{x:1},present,meta('present'));
    history.recordExternal('scene:editNative',{x:0},{x:2},missing,meta('gone'));
    expect(await history.undo()).toBe(false);
    expect(history.status()).toMatchObject({undo:1,redo:0,lastSkipped:{id:'gone',direction:'undo',reason:'NATIVE_EDIT_OBJECT_NOT_FOUND'}});
    expect(present).not.toHaveBeenCalled();
    expect(await history.undo()).toBeTruthy();
    expect(present).toHaveBeenCalledWith({x:0});
    expect(history.status()).toEqual({undo:0,redo:1,canUndo:false,canRedo:true});
  });
  it('retains unrelated external failures and never skips a generic missing native error',async()=>{
    const history=new CommandHistory({apply:vi.fn()});
    history.recordExternal('another-command',{x:0},{x:1},()=>{throw Object.assign(new Error('absent'),{code:'NATIVE_EDIT_OBJECT_NOT_FOUND'});},{source:'scene-api',id:'other'});
    await expect(history.undo()).rejects.toThrow('absent');
    expect(history.status()).toMatchObject({undo:1,redo:0});
    expect(history.status()).not.toHaveProperty('lastSkipped');
  });
});
