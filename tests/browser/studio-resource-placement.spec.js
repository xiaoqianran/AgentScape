import { test, expect, enterWorld, verifyRenderedWorld } from './fixtures.js';

const hintSelector = '.asset-placement-hint';

async function findLanding(page, state) {
  const canvas = page.locator('#viewport canvas');
  const points = await canvas.evaluate(element => {
    const box = element.getBoundingClientRect();
    return [.50,.38,.62,.26,.74,.15,.85].flatMap(x => [.57,.43,.67,.32,.77,.23].map(y => ({
      x:Math.round(box.left + box.width * x),
      y:Math.round(box.top + box.height * y)
    }))).filter(point => document.elementFromPoint(point.x, point.y) === element);
  });
  for (const point of points) {
    await page.mouse.move(point.x, point.y);
    if (await page.locator(hintSelector).getAttribute('data-placement-state') === state) return point;
  }
  throw new Error(`No ${state} landing found through the real viewport`);
}

test('library placement previews, retries after a physical obstacle, preserves search, and cancels on world switch', async ({ page, gateway }, testInfo) => {
  await enterWorld(page);
  await verifyRenderedWorld(page, testInfo);
  const objects = page.locator('#scene-object-list [data-object-id]');
  const before = await objects.count();
  const assets = page.locator('[data-product-nav="assets"]');
  const search = page.getByRole('searchbox', { name:'搜索资源' });
  const table = page.locator('.resource-console [data-asset-id="table"]');
  const place = table.getByRole('button', { name:'放置到「林间工坊」' });
  const hint = page.locator(hintSelector);
  await assets.click();
  await search.fill('table');
  await place.click();
  await expect(page.locator('.world-editor-workspace')).toHaveAttribute('aria-hidden','false');
  await expect(hint).toContainText('在「林间工坊」放置桌子');
  await expect(objects).toHaveCount(before);

  const blocked = await findLanding(page, 'blocked');
  await page.mouse.click(blocked.x, blocked.y);
  await expect(hint).toContainText('落点有障碍');
  await expect(objects).toHaveCount(before);

  // Move off the obstacle and finish the same placement, without re-arming.
  const clear = await findLanding(page, 'ready');
  await page.mouse.click(clear.x, clear.y);
  await expect(hint).toHaveCount(0);
  await expect(objects).toHaveCount(before + 1);
  const added = await page.locator('#scene-object-list [data-object-id][aria-pressed="true"]').getAttribute('data-object-id');
  expect(added).toBeTruthy();
  expect(added).not.toBe('table_01');

  await assets.click();
  await expect(search).toHaveValue('table');
  await place.click();
  await expect(hint).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hint).toHaveCount(0);
  await expect(objects).toHaveCount(before + 1);

  await assets.click();
  await expect(search).toHaveValue('table');
  await place.click();
  await expect(hint).toBeVisible();
  await page.locator('#world-select').selectOption('grand-urban-block');
  await expect(hint).toHaveCount(0);
  await expect(page.locator('main.shell')).toHaveAttribute('data-world','grand-urban-block');
  await expect(objects).toHaveCount(4);
  await testInfo.attach('placement-evidence.json', {
    body:JSON.stringify({blocked,clear,before,added,afterSwitch:await objects.count()}),
    contentType:'application/json'
  });
});
