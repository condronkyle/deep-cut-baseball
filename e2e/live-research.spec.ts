import {test,expect} from '@playwright/test';

test('live MLB research builds a validated category through the public UI',async({page})=>{
  test.skip(process.env.LIVE_MLB!=='1','Opt in to a real MLB source request');
  test.setTimeout(100000);
  await page.goto('/');
  await expect(page.locator('.category-card')).toHaveCount(6);
  await page.getByRole('textbox',{name:'Category request',exact:true}).fill(process.env.LIVE_PROMPT??'Most doubles from 2001 to 2024');
  const responsePromise=page.waitForResponse(r=>r.url().endsWith('/api/lists/generate')&&r.request().method()==='POST',{timeout:70000});
  await page.getByRole('button',{name:'Build category',exact:true}).click();
  const response=await responsePromise;
  const body=await response.json();
  expect(response.ok(),JSON.stringify(body)).toBeTruthy();
  if(process.env.LIVE_UNCACHED==='1')expect(body.cached).not.toBe(true);
  expect(body.category.count).toBe(500);
  expect(body.category.validation.checkedPlayers).toBe(3);
  await expect(page.locator('.selected-list')).toContainText(/doubles/i);
  await page.getByLabel('Your name',{exact:true}).fill('Live research test');
  await page.getByRole('button',{name:'Create game',exact:true}).click();
  await expect(page.getByText('Game lobby',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{level:1})).toContainText(/doubles/i);
  console.log(JSON.stringify({researchStatus:response.status(),cached:body.cached??false,count:body.category.count,validation:body.category.validation,roomUrl:page.url()}));
});
