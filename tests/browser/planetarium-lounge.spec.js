import {test,expect} from '@playwright/test';
test('two distinct visitors navigate, sit on physical seats, then stand',async({page})=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/examples/planetarium-lounge/');
  const status=page.getByRole('status'),read=()=>page.evaluate(()=>window.planetariumLounge.read());
  await expect(status).toHaveAttribute('data-state','ready');
  const before=await read();
  expect(before.visitors.map(v=>v.scale)).toEqual([1,1.2]);
  await page.getByRole('button',{name:'走向座位并坐下'}).click();
  await expect(status).toHaveAttribute('data-state',/done|error/,{timeout:60000});
  expect(await status.textContent()).toBe('两位访客均已坐稳。');
  const seated=await read();
  expect(seated.visitors.map(v=>v.seats.find(s=>s.posture==='seated')?.id)).toEqual(['lounge-bench','lounge-chair']);
  for(const [i,v] of seated.visitors.entries()){
    const pose=v.seats.find(s=>s.posture==='seated');
    expect(pose.evidence).toMatchObject({supported:true,legsBent:true,loadBearingVerified:false,physicsContact:false,seatHit:{id:pose.id}});
    expect(Math.hypot(...v.position.map((n,j)=>n-before.visitors[i].position[j]))).toBeGreaterThan(.4);
  }
  expect(seated.receipts.filter(r=>r.action==='sit'&&r.verified)).toHaveLength(2);
  await page.getByRole('button',{name:'起身',exact:true}).click();
  await expect(status).toHaveAttribute('data-state','done');
  expect((await read()).visitors.every(v=>v.seats.every(s=>s.posture==='standing'))).toBe(true);
  expect((await read()).receipts.filter(r=>r.action==='stand'&&r.verified)).toHaveLength(2);
  expect(errors).toEqual([]);
});
