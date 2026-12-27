import {expect,it,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withLifeWorkshop} from '../../apps/life/domain/workshop/LifeWorkshop.mjs';
import {openWorkspaceRenderer,withWorkspaceRenderer} from '../../services/workspace-providers/local-browser.mjs';

function fixture(){
  const renderer={close:vi.fn(async()=>{})};
  const launch=vi.fn(async()=>renderer);
  const foreground={browserType:()=>({launch}),close:vi.fn(async()=>{})};
  return {foreground,renderer,launch};
}

it('owns exactly one separate headless renderer, even when launch options request a visible window',async()=>{
  const {foreground,renderer,launch}=fixture();
  const lease=await openWorkspaceRenderer(foreground,{launchOptions:{channel:'chrome',headless:false}});
  expect(lease.browser).toBe(renderer);
  expect(lease.browser).not.toBe(foreground);
  expect(launch).toHaveBeenCalledExactlyOnceWith({channel:'chrome',headless:true});
  await Promise.all([lease.close(),lease.close()]);
  expect(renderer.close).toHaveBeenCalledTimes(1);
  expect(foreground.close).not.toHaveBeenCalled();
});

it('closes the owned renderer on both success and failure without closing the foreground',async()=>{
  const {foreground,renderer,launch}=fixture();
  const ok=await withWorkspaceRenderer(foreground,{},async browser=>{
    expect(browser).toBe(renderer);
    return 'ok';
  });
  expect(ok).toBe('ok');
  expect(renderer.close).toHaveBeenCalledTimes(1);
  const failure=new Error('WORKSPACE_READ_FAILED');
  await expect(withWorkspaceRenderer(foreground,{},async()=>{throw failure;})).rejects.toBe(failure);
  expect(launch).toHaveBeenCalledTimes(2);
  expect(renderer.close).toHaveBeenCalledTimes(2);
  expect(foreground.close).not.toHaveBeenCalled();
});

it('borrows only a separate workspace renderer and never closes the supplied browser',async()=>{
  const {foreground,renderer,launch}=fixture();
  expect(await withWorkspaceRenderer(foreground,{workspaceBrowser:renderer},browser=>browser)).toBe(renderer);
  await expect(withWorkspaceRenderer(foreground,{workspaceBrowser:renderer},()=>{throw Error('failure');})).rejects.toThrow('failure');
  expect(renderer.close).not.toHaveBeenCalled();
  expect(launch).not.toHaveBeenCalled();
  await expect(openWorkspaceRenderer(foreground,{workspaceBrowser:foreground})).rejects.toThrow('WORKSPACE_RENDERER_SHARED');
  expect(foreground.close).not.toHaveBeenCalled();
  expect(launch).not.toHaveBeenCalled();
});

it('does not close the foreground when opening the independent renderer fails',async()=>{
  const {foreground,launch}=fixture();
  const failure=new Error('browser unavailable');
  launch.mockRejectedValueOnce(failure);
  const run=vi.fn();
  await expect(withWorkspaceRenderer(foreground,{},run)).rejects.toBe(failure);
  expect(run).not.toHaveBeenCalled();
  expect(foreground.close).not.toHaveBeenCalled();
});

it('Life actually opens the private draft only in its owned renderer and releases it on failure',async()=>{
  const {foreground,renderer,launch}=fixture();
  const directory=await mkdtemp(join(tmpdir(),'life-workshop-renderer-'));
  const context={route:vi.fn(async()=>{}),newPage:vi.fn(async()=>({setContent:vi.fn(async()=>{})})),close:vi.fn(async()=>{})};
  renderer.newContext=vi.fn(async()=>context);
  foreground.newContext=vi.fn(async()=>{throw Error('foreground renderer unavailable for private capture');});
  const scope={owner:'owner',worldId:'world',worldSessionId:'session'};
  const authorRole={...scope,actorId:'artist'},reviewerRole={...scope,actorId:'critic'};
  const roles={active:role=>role===authorRole||role===reviewerRole};
  const failure=Error('WORKSPACE_READ_FAILED');
  try{
    await expect(withLifeWorkshop({directory,browser:foreground,roles,authorRole,reviewerRole},async workshop=>{
      await workshop.author.save('<p>private</p>');
      expect(await workshop.author.read()).toBe('<p>private</p>');
      await expect(workshop.frame()).rejects.toThrow('FORBIDDEN');
      throw failure;
    })).rejects.toBe(failure);
    expect(foreground.newContext).not.toHaveBeenCalled();
    expect(launch).toHaveBeenCalledTimes(1);
    expect(renderer.newContext).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({offline:true,javaScriptEnabled:false,serviceWorkers:'block',acceptDownloads:false}));
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(renderer.close).toHaveBeenCalledTimes(1);
    expect(foreground.close).not.toHaveBeenCalled();
  }finally{await rm(directory,{recursive:true,force:true});}
});
