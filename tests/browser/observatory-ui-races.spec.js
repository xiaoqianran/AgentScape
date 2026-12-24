import { test, expect } from './fixtures.js';

const ready = async (page, lab) => {
  await expect(page.locator('#observatory')).toHaveAttribute('data-lab', lab);
  await expect(page.locator('#observatory')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#obs-viewport canvas')).toHaveCount(1);
};

function gate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}

test('obsolete Lab import failure never interrupts the selected successor', async ({ page }) => {
  await page.goto('/observatory/?lab=physics&renderer=webgl');
  await ready(page, 'physics');
  const navigationRequested = gate(), navigationResponse = gate();
  const spatialRequested = gate(), spatialResponse = gate();
  await page.route(/\/assets\/navigation-[^/]+\.js$/, async route => {
    navigationRequested.release();
    await navigationResponse.wait;
    await route.abort('failed');
  });
  await page.route(/\/assets\/spatial-[^/]+\.js$/, async route => {
    spatialRequested.release();
    await spatialResponse.wait;
    await route.continue();
  });
  try {
    await page.locator('#obs-lab-select').selectOption('navigation');
    await navigationRequested.wait;
    await page.locator('#obs-lab-select').selectOption('spatial');
    navigationResponse.release();
    await spatialRequested.wait;
    // The old Lab's real failed import must not publish a banner or enable controls.
    await expect(page.locator('#observatory')).toHaveAttribute('aria-busy', 'true', { timeout: 3000 });
    await expect(page.locator('#obs-status-action')).toBeHidden();
    await expect(page.locator('#obs-step10')).toBeDisabled();
  } finally {
    navigationResponse.release();
    spatialResponse.release();
  }
  await ready(page, 'spatial');
  await page.locator('#obs-step10').click();
  await expect(page.locator('#obs-frame')).toHaveText('10');
});

test('manual tool results keep the invoked tool identity after selection changes', async ({ page }) => {
  await page.goto('/observatory/?lab=agent&renderer=webgl&scenario=agent.tool.get-bounds');
  await ready(page, 'agent');
  const list = page.locator('#obs-tool-list');
  await list.getByRole('option', { name: /^getBounds/ }).click();
  await expect(page.locator('#obs-tool-name')).toHaveText('getBounds');
  await page.locator('#obs-tool-args').fill('{"id":"table"}');
  // Both real DOM controls execute in the same event-loop turn so the first
  // async response inevitably resolves after the selected tool has changed.
  await page.evaluate(() => {
    document.querySelector('#obs-tool-invoke').click();
    [...document.querySelectorAll('#obs-tool-list [role="option"]')].find(item => item.querySelector('span').textContent === 'raycast').click();
  });
  await expect(page.locator('#obs-tool-name')).toHaveText('raycast');
  await expect(page.locator('#obs-tool-history article strong').first()).toHaveText('getBounds');
  await expect(page.locator('#obs-tool-result')).toContainText('"id": "table"');
  await expect(page.locator('#obs-tool-outcome')).toContainText('getBounds');
  await expect(page.locator('#obs-tool-history article').first()).toContainText('agent.tool.get-bounds');
});

test('switching a scenario keeps stale calls in attributed history, not the new response', async ({ page }) => {
  await page.goto('/observatory/?lab=agent&renderer=webgl&scenario=agent.tool.get-bounds');
  await ready(page, 'agent');
  await page.locator('#obs-tool-list').getByRole('option', { name: /^getBounds/ }).click();
  await page.locator('#obs-tool-args').fill('{"id":"table"}');
  await page.evaluate(() => {
    document.querySelector('#obs-tool-invoke').click();
    [...document.querySelectorAll('#obs-scenario-list button')].find(item => item.textContent.includes('射线检测')).click();
  });
  await expect(page).toHaveURL(/scenario=agent.tool.raycast/);
  await ready(page, 'agent');
  await expect(page.locator('[data-right-tab="tools"]')).toHaveClass(/is-active/);
  await expect(page.locator('#obs-tool-history article').first()).toContainText('agent.tool.get-bounds');
  await expect(page.locator('#obs-tool-history article strong').first()).toHaveText('getBounds');
  await expect(page.locator('#obs-tool-outcome')).toHaveText('等待调用');
  await page.locator('#obs-tool-list').getByRole('option', { name: /^raycast/ }).click();
  await page.locator('#obs-tool-args').fill('{"origin":[-4,0.5,0],"direction":[1,0,0],"maxDistance":10}');
  await page.locator('#obs-tool-invoke').click();
  await expect(page.locator('#obs-tool-result')).toContainText('"id": "near"');
  await expect(page.locator('#obs-tool-history article').first()).toContainText('agent.tool.raycast');
  await expect(page.locator('#obs-tool-outcome')).toContainText('raycast');
});
