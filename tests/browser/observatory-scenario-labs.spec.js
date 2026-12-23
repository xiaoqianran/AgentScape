import { test, expect } from './fixtures.js';

test('five live scenario labs step, replace the previous viewport and replay a checkpoint', async ({ page }) => {
  await page.goto('/observatory/?lab=physics&renderer=webgl');
  async function stepTen() {
    await expect(page.locator('#obs-viewport canvas')).toHaveCount(1);
    await expect(page.locator('#obs-frame')).toHaveText('0');
    await page.locator('#obs-step10').click();
    await expect(page.locator('#obs-frame')).toHaveText('10');
  }
  await stepTen();
  for (const lab of ['navigation', 'spatial', 'interaction']) {
    const prior = await page.locator('#obs-viewport canvas').elementHandle();
    await page.locator('#obs-lab-select').selectOption(lab);
    await expect.poll(() => prior.evaluate(canvas => canvas.isConnected)).toBe(false);
    await stepTen();
  }
  await page.getByLabel('更多控制').click();
  await page.locator('#obs-checkpoint').click();
  await expect(page.locator('#obs-checkpoint-frame')).toHaveText('10');
  await page.locator('#obs-step').click();
  await expect(page.locator('#obs-frame')).toHaveText('11');
  await page.locator('#obs-restore').click();
  await expect(page.locator('#obs-frame')).toHaveText('10');
  await page.goto('/observatory/?lab=agent&renderer=webgl');
  await stepTen();
});
