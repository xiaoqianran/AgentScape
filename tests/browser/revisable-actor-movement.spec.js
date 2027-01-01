import { expect, test } from '@playwright/test';

const url = '/examples/parallel-depot/?mode=movement';

test('role hearing redirects A and the two visible bodies undo and redo together', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await expect(page.locator('#movement')).toBeVisible();
  await expect(page.locator('#mcp')).toBeHidden();
  const west = page.locator('.tag.west'), east = page.locator('.tag.east');
  const row = async tag => (await tag.boundingBox())?.y;
  await expect(west).toBeVisible();
  await expect.poll(() => row(east)).toBeGreaterThan(100);
  const a = await row(west), b = await row(east);
  await page.locator('#start').click();
  const summary = page.locator('#summary');
  await expect(summary).toHaveAttribute('data-state', 'committed');
  await expect(page.locator('#events')).toContainText('A 听到西侧召回声');
  await expect(page.locator('#west-state')).toHaveText('已折返');
  await expect(page.locator('#east-state')).toHaveText('已到达');
  await expect.poll(() => row(west)).toBeGreaterThan(a + 20);
  await expect.poll(() => row(east)).toBeLessThan(b - 60);
  await page.locator('#undo').click();
  await expect(summary).toHaveAttribute('data-state', 'undone');
  await expect.poll(() => row(west)).toBeCloseTo(a, -1);
  await expect.poll(() => row(east)).toBeCloseTo(b, -1);
  await page.locator('#redo').click();
  await expect(summary).toHaveAttribute('data-state', 'committed');
  await expect.poll(() => row(west)).toBeGreaterThan(a + 20);
  await expect.poll(() => row(east)).toBeLessThan(b - 60);
  expect(errors).toEqual([]);
});

test('stopping A on a narrow display leaves B moving', async ({page}) => {
  await page.setViewportSize({width:390, height:844});
  await page.goto(url);
  await page.locator('#signal').selectOption('off');
  await page.locator('#start').click();
  await page.locator('#stop').click();
  await expect(page.locator('#summary')).toHaveAttribute('data-state', 'committed');
  await expect(page.locator('#west-state')).toHaveText('已取消');
  await expect(page.locator('#east-state')).toHaveText('已到达');
  await expect(page.locator('#events')).not.toContainText('听到');
});
