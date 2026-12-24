import { test, expect, chromium } from '@playwright/test';

const scene = page => page.locator('[data-view="scene"]');
const openScene = async page => {
  await page.evaluate(() => { location.hash = '#/scene'; });
  await expect(scene(page)).toHaveAttribute('data-active', '1');
};

test('prototype initializes the 3D viewport on demand and pauses/resumes without replacing the canvas', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.prototypeDraws = 0;
    for (const key of ['drawElements', 'drawArrays']) {
      const original = WebGL2RenderingContext.prototype[key];
      WebGL2RenderingContext.prototype[key] = function (...args) {
        if (this.canvas.closest('[data-view="scene"]')) window.prototypeDraws++;
        return original.apply(this, args);
      };
    }
  });
  await page.goto('/?prototype=1#/home');
  await expect(scene(page)).toHaveAttribute('data-active', '0');
  await expect(scene(page).locator('canvas')).toHaveCount(0);
  await openScene(page);
  const canvas = scene(page).locator('canvas');
  await expect(canvas).toBeVisible();
  await canvas.evaluate(node => { node.dataset.retained = 'yes'; });
  const draws = () => page.evaluate(() => window.prototypeDraws);
  await expect.poll(draws).toBeGreaterThan(0);
  await scene(page).getByRole('button', { name: /Back/ }).last().click();
  await expect(scene(page)).toHaveAttribute('data-active', '0');
  await page.waitForTimeout(150);
  const before = await draws();
  await page.waitForTimeout(350);
  expect(await draws()).toBe(before);
  await openScene(page);
  await expect(canvas).toHaveAttribute('data-retained', 'yes');
  await expect.poll(draws).toBeGreaterThan(before);
  await page.setViewportSize({ width:390, height:800 });
  await scene(page).getByRole('button', { name:'Objects', exact:true }).first().click();
  await expect(canvas).not.toBeVisible();
  await page.waitForTimeout(150);
  const hidden = await draws();
  await page.waitForTimeout(350);
  expect(await draws()).toBe(hidden);
  await scene(page).getByRole('button', { name:'Canvas', exact:true }).click();
  await expect(canvas).toBeVisible();
  await expect.poll(draws).toBeGreaterThan(hidden);
  expect(errors).toEqual([]);
});

test('prototype home and navigation stay usable when the preview cannot initialize', async ({ baseURL }) => {
  const browser = await chromium.launch({ args:['--disable-webgl'] });
  try {
    const page = await browser.newPage({ baseURL, viewport:{ width:1200,height:900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/?prototype=1#/home');
    await expect(scene(page)).toHaveAttribute('data-active', '0');
    await expect(scene(page).locator('canvas')).toHaveCount(0);
    await openScene(page);
    await expect(scene(page).getByRole('status')).toContainText('3D preview is unavailable');
    await scene(page).getByRole('button', { name: /Back/ }).last().click();
    await expect(scene(page)).toHaveAttribute('data-active', '0');
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});
