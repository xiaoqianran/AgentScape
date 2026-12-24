import { test, expect } from '@playwright/test';

// Check the card arrangement, not generated CSS-module selectors or screenshots.
async function expectCardLayout(first, second, mobile) {
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await expect.poll(async () => {
    const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
    return !!a && !!b && (mobile
      ? Math.abs(a.x - b.x) < 1 && b.y >= a.y + a.height - 1
      : Math.abs(a.y - b.y) < 1 && b.x >= a.x + a.width - 1);
  }).toBe(true);
}

for (const width of [1440, 390]) {
  test(`prototype catalogs and Arena remain usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const mobile = width === 390;
    const open = route => page.goto(`/?prototype=1#/${route}`);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await open('academy');
    const tutorials = page.getByRole('region', { name: 'Tutorials' });
    const firstTutorial = tutorials.getByRole('button', { name: /Making 3D Text/ });
    const secondTutorial = tutorials.getByRole('button', { name: /The New 3D Generation/ });
    await expectCardLayout(firstTutorial, secondTutorial, mobile);
    const academySearch = page.getByRole('searchbox', { name: 'Search tutorials' });
    await academySearch.fill('Making 3D Text');
    await expect(firstTutorial).toBeVisible();
    await expect(secondTutorial).toHaveCount(0);
    await academySearch.fill('unmatched query');
    await expect(page.getByText(/No tutorials match/)).toBeVisible();
    await academySearch.clear();
    await expect(secondTutorial).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
    if (mobile) await expect(page.getByRole('button', { name: 'New Project', exact: true })).toHaveCount(0);

    await open('templates');
    const sceneTab = page.getByRole('tab', { name: 'Scenes' });
    await sceneTab.click();
    await expect(sceneTab).toHaveAttribute('aria-selected', 'true');
    const scenes = page.getByRole('region', { name: 'Scenes', exact: true });
    const carousel = scenes.getByRole('button', { name: '3D Carousel in the Middle' });
    const website = scenes.getByRole('button', { name: 'Minimal Scrolling Website' });
    await expectCardLayout(carousel, website, mobile);
    await page.getByRole('searchbox', { name: 'Search templates' }).fill('Carousel');
    await expect(carousel).toBeVisible();
    await expect(website).toHaveCount(0);

    await open('community');
    const feed = page.getByRole('tab', { name: 'Feed' });
    await feed.click();
    await expect(feed).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText(/Your feed is empty/)).toBeVisible();
    await page.getByRole('tab', { name: 'Explore' }).click();
    const creators = page.getByRole('region', { name: 'Meet the creators' });
    await creators.getByRole('button', { name: '+ Follow', exact: true }).first().click();
    await expect(creators.getByRole('button', { name: 'Following', exact: true })).toBeVisible();

    await open('generate');
    await page.getByRole('button', { name: 'Furniture', exact: true }).click();
    const chair = page.getByRole('button', { name: /Lounge chair, walnut/ });
    const modelSearch = page.getByRole('searchbox', { name: 'Search models' });
    await expect(chair).toBeVisible();
    await expect(page.getByRole('button', { name: /Meditative athlete/ })).toHaveCount(0);
    await modelSearch.fill('unmatched query');
    await expect(page.getByText('No models match')).toBeVisible();
    await modelSearch.fill('walnut + leather');
    await chair.click();
    await expect(page.getByPlaceholder('Describe a 3D model to generate')).toHaveValue(/walnut plywood shell/);

    await open('arena');
    const choice = page.getByRole('button', { name: 'A is better' });
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Battle', exact: true }).click();
    const start = page.getByRole('button', { name: 'Start battle' });
    await expect(start).toBeDisabled();
    await page.getByRole('textbox', { name: 'Battle prompt' }).fill('A test scene');
    await expect(start).toBeEnabled();
    expect(errors).toEqual([]);
  });
}
