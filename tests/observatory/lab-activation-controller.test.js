import {describe,it,expect,vi} from 'vitest';
import {LabActivationController} from '../../apps/observatory/app/LabActivationController.js';

describe('LabActivationController',()=>{
  it('does not install a superseded asynchronously imported Lab',async()=>{
    let release;
    const gate = new Promise(resolve=>{release=resolve;});
    const app={activationVersion:0,scenarioSelectionVersion:0,scenarioLoadPromise:Promise.resolve(),
      labs:{load:()=>gate},shell:{setBusy:vi.fn(),configureToolWorkbench:vi.fn(),configureResourceWorkbench:vi.fn()}};
    const operation=new LabActivationController(app).activateLab('physics-studio');
    app.activationVersion++;
    release({labDefinition:{id:'physics-studio',create:()=>{throw Error('stale Lab instantiated');}}});
    await expect(operation).resolves.toBeUndefined();
    expect(app.activeLabId).toBeUndefined();
  });
  it('keeps a superseded asynchronous import failure out of the successor UI',async()=>{
    let reject;
    const gate = new Promise((_, fail)=>{ reject=fail; });
    const shell={setBusy:vi.fn(),configureToolWorkbench:vi.fn(),configureResourceWorkbench:vi.fn()};
    const app={activationVersion:0,scenarioSelectionVersion:0,scenarioLoadPromise:Promise.resolve(),
      labs:{load:vi.fn(()=>gate)},shell};
    const controller=new LabActivationController(app);
    const old=controller.activateLab('navigation');
    await vi.waitFor(()=>expect(app.labs.load).toHaveBeenCalledOnce());
    ++app.activationVersion;
    reject(new Error('import failed'));
    await expect(old).resolves.toBeUndefined();
    expect(shell.setBusy).toHaveBeenCalledTimes(1);
  });
  it('rejects invalid imported Lab definitions before mutating the runtime',async()=>{
    const app={activationVersion:0,scenarioSelectionVersion:0,scenarioLoadPromise:Promise.resolve(),
      labs:{load:async()=>({labDefinition:{id:'other'}})},
      shell:{setBusy:vi.fn(),configureToolWorkbench:vi.fn(),configureResourceWorkbench:vi.fn()}};
    await expect(new LabActivationController(app).activateLab('navigation')).rejects.toThrow('Invalid Observatory lab module');
    expect(app.activeLabId).toBeUndefined();
  });

  it('serializes teardown so rapid Lab switches never dispose the same renderer twice',async()=>{
    let finish;
    const gate = new Promise(resolve => { finish = resolve; });
    const old = { dispose: vi.fn(() => gate) };
    const created = [];
    const shell = new Proxy({refs:{viewport:{}}}, {get(target,key) { return key in target ? target[key] : (target[key]=vi.fn()); }});
    const app = {
      activationVersion:0, scenarioSelectionVersion:0, scenarioLoadPromise:Promise.resolve(), lab:old, shell,
      labs:{list:()=>[],load:async id=>({labDefinition:{id,title:id,scenarios:[{id:'scenario',title:'Scenario',setup() {}}],create() {
        const candidate={id,init:vi.fn(),dispose:vi.fn()}; created.push(candidate); return candidate;
      }}})}, selectScenario:vi.fn()
    };
    const controller = new LabActivationController(app);
    const first = controller.activateLab('navigation');
    await vi.waitFor(()=>expect(old.dispose).toHaveBeenCalledOnce());
    const second = controller.activateLab('spatial');
    await new Promise(resolve=>setTimeout(resolve,0));
    // The second activation must wait for the first renderer teardown.
    const duringTeardown = old.dispose.mock.calls.length;
    finish();
    await Promise.all([first,second]);
    expect(duringTeardown).toBe(1);
    expect(old.dispose).toHaveBeenCalledOnce();
    expect(created.map(lab=>lab.id)).toEqual(['spatial']);
    expect(app.lab).toBe(created[0]);
  });});
