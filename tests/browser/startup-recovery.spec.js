import { test, expect } from '@playwright/test';

test('home and Studio still start when browser storage getters throw', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    for (const key of ['indexedDB', 'localStorage', 'sessionStorage']) {
      Object.defineProperty(window, key, { get() { throw new DOMException('Access denied','SecurityError'); } });
    }
  });
  await page.goto('/');
  await expect(page.locator('#startup-progress')).toHaveCount(0);
  await page.getByText('探索世界',{exact:true}).first().click();
  await expect(page.locator('#root')).toContainText('林间工坊');
  await page.goto('/studio/?page=world&renderer=webgl');
  await expect.poll(() => page.evaluate(() =>
    window.__agentScapeStartup?.some(row => row.stage === 'first-frame')), {timeout:60000}).toBe(true);
  await expect(page.locator('#startup-progress')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an interrupted home module leaves a working retry action', async ({ page }) => {
  const entry = /\/(apps\/spline-home\/src\/main\.jsx|assets\/home-[^/]+\.js)(\?|$)/;
  await page.route(entry, route => route.abort());
  await page.goto('/');
  await expect(page.locator('#startup-progress')).toBeVisible();
  await page.unroute(entry);
  await page.locator('#startup-progress a').click();
  await expect(page.locator('#startup-progress')).toHaveCount(0);
  await expect(page.locator('#root')).toContainText('探索世界');
});
