import {expect,test} from '@playwright/test';

async function open(page){
  await page.goto('/examples/freight-lift/');
  const status=page.getByRole('status');
  await expect(status).toHaveAttribute('data-state','ready');
  const read=()=>page.evaluate(()=>window.freightLift.read());
  return {
    read,
    async run(label,wanted){
      await page.getByRole('button',{name:label,exact:true}).click();
      await expect(status).toHaveAttribute('data-state',/^(done|error)$/,{timeout:48000});
      const state=await read();
      expect(await status.getAttribute('data-state'),JSON.stringify({state:state.state,last:state.last?.code,phase:state.phase})).toBe(wanted);
      return state;
    },
    blocker:page.getByLabel('用挡板堵住二层出口'),
  };
}

test('production workshop moves a dynamic crate onto and off the real elevator',async({page})=>{
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const {run}=await open(page);
  const walk=await run('只试步行','done');
  expect(walk.walkOnly.status).toBe('failed');
  const delivered=await run('推箱上楼','done');
  expect(delivered.lastJob.result.verification.status).toBe('verified');
  expect(delivered.last).toMatchObject({ok:true,recovered:false});
  expect(delivered.last.cargoContacts).toBeGreaterThan(70);
  expect(delivered.last.pushes).toBeGreaterThan(10);
  expect(delivered.actorPosition[1]).toBeGreaterThan(1.75);
  expect(delivered.actorPosition[2]).toBeGreaterThan(2.53);
  expect(delivered.cargo[2]).toBeGreaterThan(3.16);
  expect(errors).toEqual([]);
});

test('blocked unloading cannot mint a success receipt, and the original crew descends',async({page})=>{
  const {run,blocker}=await open(page);
  await blocker.check();
  const blocked=await run('推箱上楼','error');
  expect(blocked.state).toBe('needs-recovery');
  expect(blocked.lastJob.result.verification.status).not.toBe('verified');
  expect(blocked.last).toMatchObject({code:'LIFT_EXIT_BLOCKED',needsRecovery:true});
  const bottom=await run('随台下撤','done');
  expect(bottom.state).toBe('lower');
  expect(bottom.last.recovered).toBe(true);
  expect(bottom.actorPosition[1]).toBeLessThan(.11);
  expect(bottom.cargo[1]).toBeLessThan(.28);
});
