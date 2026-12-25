import {afterEach,expect,it,vi} from 'vitest';
import {createWorkspaceControl,openWorkspace} from '../../sdk/extras/workspace.js';
import {localBrowserProvider} from '../../services/workspace-providers/local-browser.mjs';

const simple=async(ops={})=>openWorkspace({open:async()=>({capture:async()=>new Blob(['f'],{type:'image/png'}),
  click:vi.fn(),press:vi.fn(),text:vi.fn(),close:vi.fn(),...ops})},{input:true});
afterEach(()=>vi.useRealTimers());
it('revokes stale handles, rejects cancelled input and never reactivates an agent after takeover',async()=>{
  const text=vi.fn(),control=createWorkspaceControl(await simple({text}));
  const agent=control.take('agent'),user=control.take('user');
  agent.release(); await expect(agent.text('old')).rejects.toThrow();
  await user.text('hello'); await expect(user.text('no',AbortSignal.abort())).rejects.toThrow();
  user.release(); await expect(user.text('no')).rejects.toThrow();
  await expect(agent.text('old')).rejects.toThrow();
  const ctl=new AbortController(),again=control.take('agent',{signal:ctl.signal});
  ctl.abort();await expect(again.text('no')).rejects.toThrow();expect(text).toHaveBeenCalledTimes(1);
  await control.close(); expect(()=>control.take('agent')).toThrow();await expect(control.capture()).rejects.toThrow();
});
it('expires an unused handle before it can send input',async()=>{
  vi.useFakeTimers();const ctrl=createWorkspaceControl(await simple());
  const agent=ctrl.take('agent',{ttlMs:5});vi.advanceTimersByTime(6);
  await expect(agent.click({x:2,y:3})).rejects.toThrow();await ctrl.close();
});
it('rejects late results, drains earlier input, and does not dispatch stale queued input',async()=>{
  const started=Promise.withResolvers(),done=Promise.withResolvers(),text=vi.fn(async value=>{
    if(value==='first'){started.resolve();await done.promise;}
  });
  const ctrl=createWorkspaceControl(await simple({text}));
  const agent=ctrl.take('agent'),one=agent.text('first'),two=agent.text('obsolete');await started.promise;
  const user=ctrl.take('user'),three=user.text('new');expect(text).toHaveBeenCalledTimes(1);
  done.resolve();await expect(one).rejects.toThrow();await expect(two).rejects.toThrow();
  await three;expect(text.mock.calls.map(c=>c[0])).toEqual(['first','new']);await ctrl.close();
});
it('only forwards bounded plain text and supported individual keys',async()=>{
  const text=vi.fn(),press=vi.fn(),ctrl=createWorkspaceControl(await simple({text,press}));
  const user=ctrl.take('user');for(const value of ['',1,'x'.repeat(129),'bad\ntext'])await expect(user.text(value)).rejects.toThrow();
  for(const key of ['Control+V','Meta','F12'])await expect(user.press(key)).rejects.toThrow();
  await user.text('便笺 1'); await user.press('Enter'); expect(press).toHaveBeenCalledOnce();expect(text).toHaveBeenCalledOnce();
  await ctrl.close();
});
it('does not accept custom dynamic documents or hooks and preserves legacy input-only providers',async()=>{
  expect(()=>localBrowserProvider({}, {app:'note',pageHTML:'hello'})).toThrow('bundled');
  expect(()=>localBrowserProvider({}, {app:'note',bindControls:()=>{}})).toThrow('bundled');
  expect(()=>localBrowserProvider({}, {app:'custom'})).toThrow();
  const session=await openWorkspace({open:async()=>({close:vi.fn(),click:vi.fn(),capture:vi.fn()})},{input:true});
  expect(session.text).toBeUndefined();const ctrl=createWorkspaceControl(session);
  await expect(ctrl.take('user').text('hi')).rejects.toThrow('unsupported');await ctrl.close();
});

it('rejects expiry during an already dispatched input without claiming rollback',async()=>{
  vi.useFakeTimers();const began=Promise.withResolvers(),finish=Promise.withResolvers(),applied=[];
  const ctrl=createWorkspaceControl(await simple({text:async value=>{began.resolve();await finish.promise;applied.push(value);}}));
  const old=ctrl.take('agent',{ttlMs:10}), result=old.text('sent');
  await began.promise;vi.advanceTimersByTime(10);const next=ctrl.take('user');
  const newer=next.text('next');expect(applied).toEqual([]);
  finish.resolve();await expect(result).rejects.toThrow();await newer;
  expect(applied).toEqual(['sent','next']);await ctrl.close();
});
