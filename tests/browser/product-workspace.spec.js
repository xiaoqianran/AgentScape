import {test,expect} from '@playwright/test';

test('real catalog, concepts and direct navigation; no placeholder service calls',async({page})=>{
  const errors=[]; const services=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(/\/api\/|127\.0\.0\.1:(39015|8789)/.test(request.url()))services.push(request.url());});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'创造一个世界。 赋予它生命。'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'林间工坊'})).toBeVisible();
  await page.getByRole('link',{name:'探索世界',exact:true}).click();
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  await page.getByRole('searchbox',{name:'搜索世界'}).fill('Manhattan');
  await expect(page.getByRole('link',{name:/打开.*Manhattan/})).toBeVisible();
  await expect(page.locator('.as-world-card')).toHaveCount(1);
  await page.getByRole('searchbox',{name:'搜索世界'}).fill('不存在的世界123');
  await expect(page.getByText('没有符合条件的世界。')).toBeVisible();
  await page.getByRole('link',{name:'灵感宇宙',exact:true}).click();
  await expect(page).toHaveURL(/\/imagination\/$/);
  await expect(page.locator('.as-concept-card')).toHaveCount(5);
  await page.getByRole('button',{name:'奇幻',exact:true}).click();
  await expect(page.locator('.as-concept-card')).toHaveCount(2);
  await page.getByRole('button',{name:/世界尽头的门/}).click();
  const detail=page.getByRole('dialog',{name:'世界尽头的门'});
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading',{name:'实现方向'})).toBeVisible();
  await expect(detail.getByRole('link',{name:/以此为灵感/})).toHaveAttribute('href',/authoring=new.*draftName=/);
  await page.keyboard.press('Escape');
  await expect(detail).not.toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'想象力的边疆。'})).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('searchbox',{name:'全局搜索'}).fill('宇宙孤独');
  await page.getByRole('dialog',{name:'全局搜索'}).getByRole('button',{name:/宇宙孤独/}).click();
  await expect(page.getByRole('dialog',{name:'宇宙孤独'})).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('link',{name:'本机作品',exact:true}).click();
  await expect(page.getByText('还没有保存的作品')).toBeVisible();
  await page.getByRole('link',{name:'学习与开发',exact:true}).click();
  await expect(page.getByRole('link',{name:/体验世界交互/})).toHaveAttribute('href','/starter/');
  expect(errors).toEqual([]);
  expect(services).toEqual([]);
});

for(const width of [320,390,768,1440]){
 test('workspace responsive '+width,async({page})=>{
   await page.setViewportSize({width,height:900});
   for(const route of ['/','/#/worlds','/imagination/','/#/files','/#/academy']){
     await page.goto(route);
     await expect(page.locator('.as-content')).toBeVisible();
     const metrics=await page.locator('.as-main').evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth}));
     expect(metrics.scroll,route).toBeLessThanOrEqual(metrics.width+1);
     await expect(page.getByRole('link',{name:'首页',exact:true})).toBeVisible();
   }
 });
}

test('missing local covers do not make network requests',async({page})=>{
 const catalog=await page.request.get('/code-projects/catalog.json');
 const rows=await catalog.json();
 const world={...rows[0],id:'world_00000000000000000000000000000001',slug:'local-test',name:'Local Test',thumbnailUrl:'/previews/code-worlds/local-test.webp',projectUrl:'/code-projects/catalog/local-test.json',studioUrl:'/studio/?page=world&codeWorld=local-test',previewUrl:null,local:true};
 const images=[];
 page.on('request',r=>{if(r.url().includes('local-test.webp'))images.push(r.url());});
 await page.route('**/code-projects/catalog.json',route=>route.fulfill({json:[...rows,world]}));
 await page.goto('/#/worlds');
 await expect(page.getByRole('link',{name:'打开Local Test'})).toBeVisible();
 expect(images).toEqual([]);
});

test('named draft dialog and keyboard navigation',async({page})=>{
  await page.goto('/');
  const create=page.getByRole('button',{name:'创建世界',exact:true}).first();
  await create.click();
  const dialog=page.getByRole('dialog',{name:'创建世界'});
  const input=dialog.getByRole('textbox',{name:'世界名称'});
  await expect(input).toBeFocused();
  await expect(dialog.getByRole('button',{name:'创建',exact:true})).toBeDisabled();
  await input.fill('宇宙 & #01');
  await expect(dialog.getByRole('button',{name:'创建',exact:true})).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(create).toBeFocused();
  await page.getByRole('link',{name:'探索世界',exact:true}).click();
  await page.getByRole('link',{name:'跳至主要内容'}).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#as-main')).toBeFocused();
  await expect(page.getByRole('heading',{name:'世界图鉴。'})).toBeVisible();
});

test('Celestial editorial hero uses a real original local image without a renderer',async({page},testInfo)=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/');
  const art=page.locator('.as-hero .as-art-image');
  await expect(art).toBeVisible();
  await expect.poll(()=>art.evaluate(img=>img.complete&&img.naturalWidth>0)).toBe(true);
  await expect(page.locator('.as-hero-caption')).toContainText('非运行截图');
  await expect(page.locator('.as-workspace')).toHaveCSS('background-color','rgb(16, 17, 23)');
  await expect(page.locator('.as-hero canvas')).toHaveCount(0);
  await page.screenshot({path:testInfo.outputPath('celestial-home.png')});
  expect(errors).toEqual([]);
});

test('global search preserves the query and supports keyboard selection',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'创建世界',exact:true}).first().waitFor();
  await page.keyboard.press('Control+k');
  const dialog=page.getByRole('dialog',{name:'全局搜索'});
  const search=dialog.getByRole('searchbox');
  await search.fill('宇宙孤独');
  await expect(dialog.getByRole('status')).toHaveText('1 项结果');
  await search.press('ArrowDown');
  await expect(dialog.getByRole('button',{name:/宇宙孤独/})).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('宇宙孤独');
  await search.press('Enter');
  await expect(page.getByRole('dialog',{name:'宇宙孤独'})).toBeVisible();
});

for(const [pageName,label,category] of [['探索世界','世界','代码世界'],['灵感宇宙','灵感','奇幻']]){
  test(pageName+'可在窄屏重置分类和关键词',async({page})=>{
    await page.setViewportSize({width:320,height:720});
    await page.goto('/');
    await page.getByRole('link',{name:pageName,exact:true}).click();
    const filters=page.getByRole('group',{name:label+'分类'});
    const input=page.getByRole('searchbox',{name:'搜索'+label});
    await filters.getByRole('button',{name:category}).click();
    await input.fill('无匹配内容xyz');
    const count=page.locator('.as-count').getByRole('status');
    await expect(count).toHaveText(/^0 /);
    await expect(page.locator('.as-content .as-empty')).toBeVisible();
    await expect(page.locator('.as-gallery-controls')).toBeInViewport({ratio:1});
    await page.getByRole('button',{name:'重置筛选'}).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    await expect(filters.getByRole('button',{name:'全部',pressed:true})).toBeVisible();
    await expect(count).toHaveText(/^[1-9]/);
    await expect(page.locator('.as-content .as-empty')).toHaveCount(0);
  });
}
