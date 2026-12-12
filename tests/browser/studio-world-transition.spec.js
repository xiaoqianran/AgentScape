import { test, expect } from '@playwright/test';

test('new and saved drafts never expose the bootstrap world', async ({page}) => {
  await page.addInitScript(() => {
    window.visibleWorlds = [];
    function sample() {
      const picker = document.querySelector('#world-select');
      if (picker && getComputedStyle(picker).visibility === 'visible' && picker.getClientRects().length) {
        if (window.visibleWorlds.at(-1) !== picker.value) window.visibleWorlds.push(picker.value);
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  await page.goto('/studio/?page=world&authoring=new&draftName=Ocean');
  const assertDraft = async () => {
    await expect(page.locator('#world-select')).toBeVisible({timeout:60000});
    await expect(page.locator('#world-select')).toHaveValue('runtime:draft');
    await expect(page.locator('#scene-world-title')).toHaveText('Ocean');
    await expect(page.locator('.editor-statusbar')).toContainText('Ocean');
    await page.waitForFunction(()=>window.visibleWorlds.length>0);
    expect(await page.evaluate(()=>window.visibleWorlds)).toEqual(['runtime:draft']);
  };
  await assertDraft();
  await page.locator('details.scene-menu > summary').click();
  await page.locator('#authoring-save').click();
  await expect(page).toHaveURL(/authoring=world_/);
  await page.reload();
  await assertDraft();
  await page.locator('#world-select').selectOption('woodland-workshop');
  await expect(page.locator('#world-select')).toHaveValue('woodland-workshop');
  await expect(page.locator('#viewport')).not.toHaveAttribute('aria-busy','true');
  await page.goBack();
  await expect(page.locator('#world-select')).toHaveValue('runtime:draft');
  await expect(page.locator('#scene-world-title')).toHaveText('Ocean');
  await page.goForward();
  await expect(page.locator('#world-select')).toHaveValue('woodland-workshop');
  await expect(page.locator('#scene-world-title')).toHaveText('林间工坊');
});

test('history restores a code world after switching to its base environment', async ({page}) => {
  await page.goto('/studio/?page=world&codeWorld=semantic-workshop');
  const selector=page.locator('#world-select');
  const preview=page.locator('.studio-code-project-viewport canvas');
  await expect(preview).toBeVisible({timeout:60000});
  await selector.selectOption('woodland-workshop');
  await expect(page).toHaveURL(/world=woodland-workshop/);
  await expect(preview).toBeHidden();
  await page.goBack();
  await expect(preview).toBeVisible({timeout:30000});
  await expect(selector).toHaveValue('runtime:code-project');
  await expect(page.locator('#viewport')).not.toHaveAttribute('aria-busy','true');
  await page.goForward();
  await expect(selector).toHaveValue('woodland-workshop');
  await expect(preview).toBeHidden();
});
