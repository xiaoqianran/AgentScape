import {test,expect} from '@playwright/test';

test('Life fulfils a real cafe order, pays once and buys a lamp that survives reload',async({page})=>{
  test.slow();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/apps/life/');
  const status=page.getByRole('status');
  await expect(status).toContainText('欢迎来到晨光街区',{timeout:90000});
  await expect(page.locator('#viewport canvas')).toHaveCount(1);
  await expect(page.locator('#make')).toBeDisabled();
  await page.getByRole('button',{name:'咖啡店',exact:true}).click();
  await expect(status).toContainText('已到达咖啡店',{timeout:60000});
  await page.getByRole('button',{name:'制饮'}).click();
  await expect(status).toContainText('咖啡已制作',{timeout:60000});
  await expect(page.locator('#stock')).toHaveText('2');
  await page.getByRole('button',{name:'取杯'}).click();
  await expect(status).toContainText('已拿起',{timeout:60000});
  await page.getByRole('button',{name:'送到客桌'}).click();
  await expect(status).toContainText('订单履约完成',{timeout:60000});
  await expect(page.locator('#order')).toHaveText('已送达');
  await expect(page.getByRole('button',{name:'送到客桌'})).toBeDisabled();
  await expect(page.locator('#wallet')).toHaveText('0');
  await page.locator('#wage').click();
  await expect(status).toContainText('工资已入账并保存',{timeout:60000});
  await expect(page.locator('#wallet')).toHaveText('12');
  await expect(page.locator('#wage')).toBeDisabled();
  await page.getByRole('button',{name:'商店',exact:true}).click();
  await expect(status).toContainText('已到达商店',{timeout:60000});
  await page.locator('#buy').click();
  await expect(status).toContainText('台灯已购买并保存',{timeout:60000});
  await expect(page.locator('#wallet')).toHaveText('4');
  await expect(page.locator('#buy')).toBeDisabled();
  await page.locator('#place').click();
  await expect(status).toContainText('台灯已放在住宅桌面并保存',{timeout:90000});
  const position=async()=>JSON.parse(await page.locator('#pose-life_player').getAttribute('data-position'));
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
  await page.locator('#resident-tools summary').click();
  await expect.poll(async()=>distance(await position(),[-7,0,-1.6])).toBeLessThan(2);
  await expect(page.locator('#place')).toBeDisabled();
  await page.getByRole('button',{name:'保存并下次继续'}).click();
  await expect(status).toContainText('已保存');
  // Compare the live pose and the restored UI against the actual committed
  // bundle, not a potentially stale pre-save position-panel sample.
  const savedPosition=await page.evaluate(()=>JSON.parse(localStorage.getItem('agentscape.life.district.v1'))
    .bundle.snapshot.objects.find(item=>item.id==='life_player').transform.position);
  expect(savedPosition).toHaveLength(3);
  expect(savedPosition.every(Number.isFinite)).toBe(true);
  await expect.poll(async()=>distance(await position(),savedPosition)).toBeLessThan(.3);
  await page.reload();
  await expect(status).toContainText('已恢复街区存档',{timeout:90000});
  await expect(page.locator('#stock')).toHaveText('2');
  await expect(page.locator('#order')).toHaveText('已送达');
  await expect(page.locator('#wallet')).toHaveText('4');
  await expect(page.locator('#wage')).toBeDisabled();
  await expect(page.locator('#buy')).toBeDisabled();
  await expect(page.locator('#viewport canvas')).toHaveCount(1);

  // The exact six-leg post-save route runs in life-district.test.js.
  // Retain real navigation, restored position, and the venue-specific browser controls.
  await expect(page.getByRole('button',{name:'住宅',exact:true})).toHaveAttribute('aria-current','location');
  await expect(page.locator('#place')).toBeDisabled();
  await expect.poll(async()=>distance(await position(),savedPosition)).toBeLessThan(.3);
  const arrive=async(label,target)=>{
    const button=page.getByRole('button',{name:label,exact:true});
    await button.click();
    await expect(status).toContainText('已到达'+label,{timeout:90000});
    await expect(button).toHaveAttribute('aria-current','location');
    await expect.poll(async()=>distance(await position(),target)).toBeLessThan(.3);
    await expect(page.locator('#viewport canvas')).toHaveCount(1);
  };
  await arrive('音乐厅',[-14,0,.7]);
  await expect(page.locator('#music-tools')).toBeVisible();
  await expect(page.locator('[data-midi="60"]')).toBeDisabled();
  await page.locator('#music-audio').click();
  await expect(status).toContainText('声音已启用',{timeout:30000});
  await page.locator('[data-midi="60"]').click();
  await expect(status).toContainText('琴键已演奏：C4',{timeout:90000});
  await arrive('创作工作室',[14,0,.7]);
  await expect(page.locator('#music-tools')).toBeHidden();
  await expect(page.locator('#workshop-tools')).toBeVisible();
  await expect(page.locator('#workshop-status')).toHaveAttribute('data-workshop-state','unavailable');
  await expect(page.locator('#wallet')).toHaveText('4');
  expect(errors).toEqual([]);
});
