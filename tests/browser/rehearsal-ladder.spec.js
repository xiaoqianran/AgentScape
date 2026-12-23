import {expect,test} from '@playwright/test';

async function openLadder(page) {
  await page.goto('/examples/rehearsal-loft/ladder.html');
  const status=page.getByRole('status');
  await expect(status).toHaveAttribute('data-state','ready');
  return {
    state:()=>page.evaluate(()=>window.rehearsalLadder.read()),
    run:async (name,expected)=>{
      await page.getByRole('button',{name,exact:true}).click();
      await expect(status).toHaveAttribute('data-state',/^(done|error)$/,{timeout:35000});
      const snapshot=await page.evaluate(()=>window.rehearsalLadder.read());
      expect(await status.getAttribute('data-state'),JSON.stringify(snapshot)).toBe(expected);
      return snapshot;
    },
    block:(kind,enabled)=>page.locator('#block-'+kind).setChecked(enabled),
  };
}

test('kinematically docks the ladder, verifies each physical rung and walks out on the isolated deck',async({page})=>{
  const errors=[];
  page.on('pageerror',x=>errors.push(x.message));
  const {run}=await openLadder(page);
  let proof=await run('攀登','error');
  expect(proof.error).toBe('LADDER_NOT_DOCKED');
  expect(proof.position[1]).toBeLessThan(.12);
  proof=await run('尝试只走路','done');
  expect(proof.noWalk.status).toBe('failed');
  proof=await run('移梯到泊位','done');
  expect(proof.ladder).toMatchObject({docked:true,lastMove:{physicsVerified:true,locked:true}});
  expect(proof.ladder.position[0]).toBeCloseTo(.55,2);
  const actionRoute=(await page.evaluate(()=>window.rehearsalLadder.previewRoute())).actionRoute;
  expect(actionRoute).toMatchObject({reachable:true,executionVerified:false});
  expect(actionRoute.legs.find(l=>l.kind==='action')).toMatchObject({name:'climb',interaction:{args:{dockRevision:proof.ladder.revision}}});
  proof=await run('尝试只走路','done');
  expect(proof.noWalk.status).toBe('failed');
  proof=await run('攀登','done');
  expect(proof.lastJob.verification.status).toBe('verified');
  expect(proof.lastPlan).toMatchObject({reachable:true,executionVerified:false,legs:[
    {kind:'walk'},{kind:'climb',dockRevision:proof.ladder.revision}
  ]});
  const climb=proof.climb.last;
  expect(climb).toMatchObject({ok:true,grounded:true,walkOut:true,graspVerified:false,pose:{sample:{physicsContact:false}}});
  expect(climb.rungs.length).toBe(7);
  expect(climb.pose.maxHands).toBeGreaterThanOrEqual(1);
  expect(climb.pose.maxFeet).toBeGreaterThanOrEqual(1);
  expect(climb.pose.alignedTicks).toBeGreaterThan(0);
  expect(climb.rungs.some(rung=>rung.pose?.plantedHands>=1&&rung.pose?.plantedFeet>=1)).toBe(true);
  expect(new Set(climb.rungs.map(rung=>rung.id)).size).toEqual(climb.rungs.length);
  expect(climb.trajectory[0][1]).toBeLessThan(.12);
  expect(climb.maxStep).toBeLessThan(.14);
  expect(climb.trajectory.filter(pos=>pos[1]>.20&&pos[1]<1.75).length).toBeGreaterThanOrEqual(8);
  expect(proof.position[1]).toBeGreaterThan(1.8);
  expect(proof.position[2]).toBeGreaterThan(3);
  expect(proof.ladder.occupied).toBe(false);
  expect(errors).toEqual([]);
});

test('a physically blocked docking path cannot mint a lock; a blocked climb cannot mint an arrival',async({page})=>{
  const {run,block}=await openLadder(page);
  await block('dock',true);
  let proof=await run('移梯到泊位','error');
  expect(proof.error).toBe('LADDER_DOCK_BLOCKED');
  expect(proof.ladder.locked).toBe(false);
  await block('dock',false);
  proof=await run('移梯到泊位','done');
  expect(proof.ladder.locked).toBe(true);
  await block('exit',true);
  proof=await run('攀登','error');
  expect(proof.lastJob.verification.status).not.toBe('verified');
  expect(proof.climb.last.ok).toBe(false);
  expect(proof.climb.last.walkOut).toBe(false);
  expect(proof.climb.state).toBe('needs-recovery');
  proof=await run('沿梯下撤','done');
  expect(proof.climb.last).toMatchObject({ok:true,recovered:true,grounded:true,walkOut:false});
  expect(proof.position[1]).toBeLessThan(.12);
  expect(proof.ladder.occupied).toBe(false);
});
