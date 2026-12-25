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
  await page.getByRole('button',{name:'保存并下次继续'}).click();
  await expect(status).toContainText('已保存');
  await page.reload();
  await expect(status).toContainText('已恢复街区存档',{timeout:90000});
  await expect(page.locator('#stock')).toHaveText('2');
  await expect(page.locator('#order')).toHaveText('已送达');
  await expect(page.locator('#wallet')).toHaveText('4');
  await expect(page.locator('#wage')).toBeDisabled();
  await expect(page.locator('#buy')).toBeDisabled();
  await expect(page.locator('#viewport canvas')).toHaveCount(1);

  // Every location is reached by the same solver-backed actor after reload.
  for(const label of ['音乐厅','住宅','咖啡店','商店','创作工作室','音乐厅']){
    const button=page.getByRole('button',{name:label,exact:true});
    await button.click();
    await expect(status).toContainText('已到达'+label,{timeout:90000});
    await expect(button).toHaveAttribute('aria-current','location');
    await expect(page.locator('#viewport canvas')).toHaveCount(1);
  }
  await expect(page.locator('#workshop-status')).toHaveAttribute('data-workshop-state','unavailable');
  await expect(page.locator('[data-midi="60"]')).toBeDisabled();
  await page.locator('#music-audio').click();
  await expect(status).toContainText('声音已启用',{timeout:30000});
  await page.locator('[data-midi="60"]').click();
  await expect(status).toContainText('琴键已演奏：C4',{timeout:90000});
  await expect(page.locator('#wallet')).toHaveText('4');
  expect(errors).toEqual([]);
});
