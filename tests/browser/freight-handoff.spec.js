import {readFile} from 'node:fs/promises';
import {expect,test} from '@playwright/test';

const file={name:'freight-handoff.agentscape.json',mimeType:'application/json'};
async function openArchive(page,buffer){
  await page.getByLabel('打开接力文件').setInputFiles({...file,buffer});
}
async function save(page){
  const event=page.waitForEvent('download');
  await page.getByRole('button',{name:'保存作品'}).click();
  return readFile(await (await event).path());
}
const read=page=>page.evaluate(()=>window.freightHandoff.read());
const status=page=>page.getByRole('status');
const savedCargo=body=>body.runtime.snapshot.nativePhysics.bodies.find(b=>b.id==='freight_crate').pose.position.map(n=>Math.round(n*1000)/1000);

test('external cargo survives a portable project and executes again in a clean browser without its original asset URL',async({page,browser,baseURL})=>{
  await page.goto('/examples/freight-lift/handoff.html');
  await expect(status(page)).toHaveAttribute('data-state','ready');
  const before=await read(page);
  expect(before.world.cargoVisual.kind).toBe('procedural');
  await page.getByRole('button',{name:'换成实物 GLB'}).click();
  await expect(status(page)).toHaveAttribute('data-state',/done|error/);
  expect(await status(page).innerText()).toContain('外观已替换');
  const changed=await read(page);
  expect(changed.world.cargoVisual).toMatchObject({kind:'external-glb',meshes:2});
  expect(changed.last.result.verification.status).toBe('verified');
  for(const id of ['porter','assistant','freight_platform','freight_crate']){
    expect(changed.entities[id].uuid).toBe(before.entities[id].uuid);
    expect(changed.entities[id].physics).toEqual(before.entities[id].physics);
    const prior=before.entities[id].position;
    const delta=Math.hypot(...changed.entities[id].position.map((v,i)=>v-prior[i]));
    expect(delta).toBeLessThan(id==='freight_crate'?.025:.002);
  }

  const saved=await save(page), body=JSON.parse(saved.toString());
  expect(body.state).toEqual({state:'lower',blocked:false,external:true});
  expect(Buffer.from(body.resources['cheesebox.glb'].base64,'base64')).toHaveLength(492280);
  expect(body.runtime.snapshot.nativePhysics.bodies.find(b=>b.id==='freight_crate')).toMatchObject({body:'dynamic'});
  const corrupted=Buffer.from(JSON.stringify({...body,integrity:'0'.repeat(64)}));
  await openArchive(page,corrupted);
  await expect(status(page)).toHaveAttribute('data-state','error');
  expect((await read(page)).entities.freight_crate.uuid).toBe(changed.entities.freight_crate.uuid);

  const clean=await browser.newContext({baseURL});
  try{
    await clean.route('**/assets/freight/**',route=>route.abort());
    const next=await clean.newPage();
    const errors=[];
    next.on('pageerror',error=>errors.push(error.message));
    await next.goto('/examples/freight-lift/handoff.html');
    await expect(status(next)).toHaveAttribute('data-state','offline');
    await openArchive(next,saved);
    await expect(status(next)).toHaveAttribute('data-state',/done|error/);
    expect(await status(next).innerText()).toContain('已在新会话重开');
    const fresh=await read(next);
    expect(fresh.entities.freight_crate.uuid).not.toBe(changed.entities.freight_crate.uuid);
    expect(fresh.entities.freight_crate.physics).toEqual(changed.entities.freight_crate.physics);
    expect(fresh.openedCargo).toEqual(savedCargo(body));
    expect(fresh.nativeRestore).toMatchObject({restored:5,skipped:[]});
    expect(fresh.world.cargoVisual).toEqual(changed.world.cargoVisual);
    expect(fresh.last).toBeNull();
    expect(fresh.receipt).toBe('unverified');
    await next.getByRole('button',{name:'推箱上楼'}).click();
    await expect(status(next)).toHaveAttribute('data-state',/done|error/,{timeout:55000});
    expect(await status(next).innerText()).toContain('卸货验收');
    const delivered=await read(next);
    expect(delivered.world).toMatchObject({state:'upper',last:{ok:true}});
    expect(delivered.last.result.verification.status).toBe('verified');
    expect(delivered.receipt).toBe('verified');
    const finished=await save(next);
    await openArchive(next,finished);
    await expect(status(next)).toHaveAttribute('data-state',/done|error/);
    expect(await status(next).innerText()).toContain('已在新会话重开');
    const complete=await read(next);
    expect(complete).toMatchObject({world:{state:'upper',cargoVisual:{kind:'external-glb',meshes:2}},last:null,receipt:'unverified'});
    expect(complete.openedCargo).toEqual(savedCargo(JSON.parse(finished.toString())));
    expect(errors).toEqual([]);
  }finally{await clean.close();}
});
