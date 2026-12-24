import { test, expect } from '@playwright/test';

test('prototype rejects unknown or inherited hash routes and preserves browser history', async ({ page }) => {
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  for (const hash of ['__proto__', 'constructor', '%E0%A4%A', 'unknown', '']) {
    await page.goto('/?prototype=1#/' + hash);
    await expect(page.getByRole('heading', { name: 'Welcome back, xiaoqianran' })).toBeVisible();
  }
  await page.getByRole('link', { name: 'My files', exact: true }).click();
  await expect(page).toHaveURL(/#\/files$/);
  await page.getByRole('link', { name: 'Templates', exact: true }).click();
  await expect(page).toHaveURL(/#\/templates$/);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Search files' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#\/files$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goForward();
  await expect(page).toHaveURL(/#\/templates$/);
  expect(failures).toEqual([]);
});

test('prototype modal ownership and search keyboard focus are exclusive and restored', async ({ page }) => {
  await page.goto('/?prototype=1#/files');
  const trigger = page.getByRole('button', { name: 'New Project', exact: true }).last();
  await trigger.click();
  await expect(page.getByLabel('Project name')).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(page.getByLabel('Project name')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  const searchTrigger = page.getByRole('button', { name: 'Search files' });
  await searchTrigger.click();
  const dialog = page.getByRole('dialog', { name: 'Search files' });
  const input = dialog.getByRole('searchbox');
  await expect(input).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.locator('button').last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(input).toBeFocused();
  await input.fill('no-matching-files-xyz');
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Close search' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(searchTrigger).toBeFocused();
  await expect(dialog).toHaveCount(0);
});
