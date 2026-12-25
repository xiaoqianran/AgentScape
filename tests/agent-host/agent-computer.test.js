import {expect,it,vi} from 'vitest';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';

const principal={};
function fixture(close=async()=>{}) {
  const created=vi.fn(async()=>({route:async()=>{},newPage:async()=>({setContent:async()=>{}}),close}));
  const host=createAgentComputerHost({newContext:created},{owners:[{actorId:'ada',principal}]});
  return {host,created,run:action=>host.dispatch(principal,{actorId:'ada',action})};
}
it('does not allocate a context for a forged identity or an unrecognized action',async()=>{
  const {host,created,run}=fixture();
  await expect(host.dispatch({},{actorId:'ada',action:'open'})).rejects.toMatchObject({code:'WORKSPACE_FORBIDDEN'});
  await expect(run('navigate')).rejects.toMatchObject({code:'WORKSPACE_BAD_COMMAND'});
  expect(created).not.toHaveBeenCalled();await host.close();
});
it('closed host cannot be reopened behind an in-flight release',async()=>{
  const release=Promise.withResolvers(),{host,created,run}=fixture(()=>release.promise);
  await run('open');const closed=run('close'),reopened=run('open'),stopped=host.close();
  release.resolve();await closed;await stopped;
  await expect(reopened).rejects.toMatchObject({code:'WORKSPACE_HOST_CLOSED'});
  expect(created).toHaveBeenCalledTimes(1);
});
it('isolates and charges a lease whose underlying release was not confirmed',async()=>{
  const {host,created,run}=fixture(async()=>{throw Error('failed close');});
  await run('open');await expect(run('close')).rejects.toThrow();
  await expect(run('open')).rejects.toThrow();expect(created).toHaveBeenCalledTimes(1);
  await expect(host.close()).rejects.toMatchObject({code:'WORKSPACE_CLEANUP_FAILED'});
});
