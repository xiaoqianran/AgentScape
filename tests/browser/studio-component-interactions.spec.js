import { test, expect, enterWorld } from './fixtures.js';

test('Studio resource categories and build input use real product navigation', async ({ page, gateway }) => {
  await page.goto('/studio/?page=worlds');
  await page.locator('[data-product-nav="assets"]').click();
  const images = page.locator('[data-resource-kind="images"]');
  await images.click();
  await expect(images).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#resource-search')).toHaveAttribute('placeholder', '搜索图片…');
  const worlds = page.locator('[data-resource-kind="worlds"]');
  await worlds.click();
  await expect(worlds).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#resource-list')).toHaveAttribute('data-kind', 'worlds');
  await page.locator('[data-product-nav="build"]').click();
  await page.locator('[data-build-mode="world"]').click();
  await page.locator('#build-prompt').fill('A quiet garden world');
  await expect(page.locator('#build-prompt')).toHaveValue('A quiet garden world');
  await expect(page.locator('#build-generate')).toBeDisabled();
  await page.locator('#build-cost-confirm').check();
  await expect(page.locator('#build-cost-confirm')).toBeChecked();
});

test('Studio editor header opens developer settings and toggles cinematic mode', async ({ page, gateway }) => {
  await enterWorld(page);
  const toggle = page.locator('#cinematic-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#open-developer').click();
  await expect(page.locator('#developer-dialog')).toBeVisible();
});
