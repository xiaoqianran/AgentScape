import { test, expect } from '@playwright/test';

test('prototype editors retain desktop dimensions, selection and native canvas', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?prototype=1#/scene');
  const scene = page.locator('[data-view="scene"]');
  const [objects, inspector] = [scene.locator('aside').first(), scene.locator('aside').last()];
  await expect(scene.getByRole('navigation', { name: 'Scene editor panels', includeHidden: true })).toBeHidden();
  await expect.poll(async () => (await objects.boundingBox()).width).toBe(320);
  await expect.poll(async () => (await inspector.boundingBox()).width).toBe(230);
  await expect(scene.locator('canvas')).toBeVisible();
  await objects.getByRole('treeitem', { name: 'sphere pink' }).click();
  await expect(inspector.locator('section').filter({ hasText: 'Selection' }).getByText('sphere pink', { exact: true })).toBeVisible();
  await objects.getByRole('button', { name: 'Assets', exact: true }).click();
  await expect(objects.getByText('Material Assets', { exact: true })).toBeVisible();
  await expect(objects.getByRole('button', { name: 'salmon', exact: true })).toBeVisible();
  await objects.getByRole('button', { name: 'Back' }).click();

  await page.goto('/?prototype=1#/design');
  const design = page.locator('[data-view="design"]');
  const [layers, properties] = [design.locator('aside').first(), design.locator('aside').last()];
  await expect.poll(async () => (await layers.boundingBox()).width).toBe(320);
  await expect.poll(async () => (await properties.boundingBox()).width).toBe(230);
  await layers.getByRole('button', { name: 'Layers' }).click();
  await layers.getByRole('treeitem', { name: 'Moodboard' }).click();
  await expect(properties.getByText('Moodboard', { exact: true })).toBeVisible();
  await expect(design.locator('button[data-selected="true"]')).toContainText('Moodboard');
  await layers.getByRole('button', { name: 'Agent' }).click();
  await layers.getByRole('button', { name: 'Build a notes app' }).click();
  await expect(layers.getByRole('textbox')).toHaveValue('Build a notes app');
});

test('prototype mobile panels preserve selection while switching', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/?prototype=1#/scene');
  const scene = page.locator('[data-view="scene"]');
  const nav = scene.getByRole('navigation', { name: 'Scene editor panels' });
  await nav.getByRole('button', { name: 'Objects' }).click();
  await expect.poll(async () => (await scene.locator('aside').first().boundingBox()).width).toBe(390);
  await scene.getByRole('treeitem', { name: 'ring gold' }).click();
  await nav.getByRole('button', { name: 'Inspector' }).click();
  await expect(scene.locator('aside').last().getByText('ring gold', { exact: true })).toBeVisible();
  await expect(scene.locator('aside').first()).toBeHidden();
  await expect.poll(async () => (await scene.locator('aside').last().boundingBox()).width).toBe(390);
  await nav.getByRole('button', { name: 'Canvas' }).click();
  await expect(scene.locator('canvas')).toBeVisible();
  await expect(scene.locator('aside').last()).toBeHidden();

  await page.goto('/?prototype=1#/design');
  const design = page.locator('[data-view="design"]');
  const panels = design.getByRole('navigation', { name: 'Design editor panels' });
  await panels.getByRole('button', { name: 'Layers & agent' }).click();
  await expect.poll(async () => (await design.locator('aside').first().boundingBox()).width).toBe(390);
  await design.getByRole('button', { name: 'Layers', exact: true }).click();
  await design.getByRole('treeitem', { name: 'Moodboard' }).click();
  await panels.getByRole('button', { name: 'Inspector' }).click();
  await expect(design.locator('aside').last().getByText('Moodboard', { exact: true })).toBeVisible();
  await expect(design.locator('aside').first()).toBeHidden();
  await expect.poll(async () => (await design.locator('aside').last().boundingBox()).width).toBe(390);
  await panels.getByRole('button', { name: 'Canvas' }).click();
  await expect(design.locator('button[data-selected="true"]')).toContainText('Moodboard');
});
