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

test('prototype stops rendering a hidden mobile canvas before ResizeObserver delivery', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.prototypeDraws = 0;
    for (const key of ['drawElements','drawArrays']) {
      const original = WebGL2RenderingContext.prototype[key];
      WebGL2RenderingContext.prototype[key] = function (...args) {
        if (this.canvas.closest('[data-view="scene"]')) window.prototypeDraws++;
        return original.apply(this,args);
      };
    }
    // Simulate late observation without changing CSS or skipping render calls.
    const Original = window.ResizeObserver;
    window.ResizeObserver = class extends Original {
      constructor(callback) {
        super((entries, observer) => {
          if (window.holdViewportResize && entries.some(({ target }) =>
            target.querySelector('canvas')?.closest('[data-view="scene"]'))) {
            window.pendingViewportResize = () => callback(entries, observer);
            return;
          }
          callback(entries, observer);
        });
      }
    };
  });
  await page.setViewportSize({ width:390, height:800 });
  await page.goto('/?prototype=1#/scene');
  await expect(scene(page)).toHaveAttribute('data-active','1');
  const canvas = scene(page).locator('canvas');
  const draws = () => page.evaluate(() => window.prototypeDraws);
  await expect(canvas).toBeVisible();
  await expect.poll(draws).toBeGreaterThan(0);
  await canvas.evaluate(node => { node.dataset.retained = 'yes'; });
  await page.evaluate(() => { window.holdViewportResize = true; });
  await scene(page).getByRole('button', { name:'Objects', exact:true }).first().click();
  await expect(canvas).not.toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(window.pendingViewportResize))).toBe(true);
  const hidden = await draws();
  await page.waitForTimeout(350);
  expect(await draws()).toBe(hidden);
  await page.evaluate(() => {
    window.holdViewportResize = false;
    window.pendingViewportResize?.();
    window.pendingViewportResize = null;
  });
  await scene(page).getByRole('button', { name:'Canvas', exact:true }).click();
  await expect(canvas).toHaveAttribute('data-retained','yes');
  await expect(canvas).toBeVisible();
  await expect.poll(draws).toBeGreaterThan(hidden);
  expect(errors).toEqual([]);
});
