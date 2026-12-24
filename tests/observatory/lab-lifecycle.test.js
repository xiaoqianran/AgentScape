import {describe,it,expect,vi} from 'vitest';
import {disposeLabProbes, applyLabDebugLayers, DEBUG_SETTERS, initializeLabCandidate, toggleSceneProbe} from '../../apps/observatory/app/LabLifecycle.js';
import {ToolWorkbenchController} from '../../apps/observatory/ui/workbench/ToolWorkbench.js';

describe('Observatory lifecycle and tools',()=>{
  it('releases each active probe once and clears its UI state',()=>{
    const remove=vi.fn(),dispose=vi.fn(),reset=vi.fn();
    const app={residentCullingProbe:{scene:{remove},result:{mesh:{},dispose}},indirectDrawProbe:null,compactionProbe:null,shell:{setResidentCullingResult:reset}};
    disposeLabProbes(app);disposeLabProbes(app);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledWith(null);
    expect(app.residentCullingProbe).toBeNull();
  });
  it('cancels late probe results without adding to the previous Lab or clearing a successor',async()=>{
    const oldScene={add:vi.fn(),remove:vi.fn()}, newScene={add:vi.fn(),remove:vi.fn()};
    const setResult=vi.fn(),setBusy=vi.fn();
    const app={lab:{scene:oldScene,renderer:{}},activationVersion:1,shell:{setCompactionResult:setResult,setCompactionBusy:setBusy}};
    let finish;
    const late={supported:true,mesh:{},dispose:vi.fn()};
    const create=vi.fn(()=>new Promise(resolve=>{finish=resolve;}));
    const first=toggleSceneProbe(app,'compactionProbe',create);
    await toggleSceneProbe(app,'compactionProbe',create);
    expect(create).toHaveBeenCalledOnce();
    app.activationVersion++;
    disposeLabProbes(app);
    app.lab={scene:newScene,renderer:{}};
    const fresh={supported:true,mesh:{},dispose:vi.fn()};
    await toggleSceneProbe(app,'compactionProbe',async()=>fresh);
    finish(late);
    await first;
    expect(late.dispose).toHaveBeenCalledOnce();
    expect(oldScene.add).not.toHaveBeenCalled();
    expect(newScene.add).toHaveBeenCalledWith(fresh.mesh);
    expect(app.compactionProbe.result).toBe(fresh);
    expect(setResult).toHaveBeenLastCalledWith(fresh);
    await toggleSceneProbe(app,'compactionProbe',create);
    expect(newScene.remove).toHaveBeenCalledWith(fresh.mesh);
    expect(fresh.dispose).toHaveBeenCalledOnce();
    expect(setResult).toHaveBeenLastCalledWith(null);
  });
  it('maps enabled debug inputs to production lab setters',()=>{
    const setGridVisible=vi.fn(),setNativeDebug=vi.fn();
    applyLabDebugLayers({setGridVisible,setNativeDebug},{'grid-debug':{checked:true},'native-debug':{checked:false}});
    expect(setGridVisible).toHaveBeenCalledWith(true);
    expect(setNativeDebug).toHaveBeenCalledWith(false);
    expect(Object.keys(DEBUG_SETTERS).length).toBeGreaterThan(10);
  });
  it('maintains the existing tool-workbench interface',()=>{
    expect(['configureToolWorkbench','renderToolList','selectTool','invokeSelectedTool','renderToolHistory'].every(name=>typeof ToolWorkbenchController.prototype[name]==='function')).toBe(true);
  });
  it('disposes an outdated asynchronously initialized Lab',async()=>{
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    const dispose=vi.fn();let current=true;
    const pending=initializeLabCandidate({init:()=>gate,dispose},()=>current);
    current=false;release();
    expect(await pending).toBe(false);
    expect(dispose).toHaveBeenCalledOnce();
  });
  it('disposes an unsuccessfully initialized Lab and preserves current errors',async()=>{
    const dispose=vi.fn();
    await expect(initializeLabCandidate({init:()=>Promise.reject(new Error('GPU unavailable')),dispose},()=>true)).rejects.toThrow('GPU unavailable');
    expect(dispose).toHaveBeenCalledOnce();
  });
});
