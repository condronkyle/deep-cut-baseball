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

test('the exact all-time OPS request includes historical MLB records',async({page,request})=>{
  test.skip(process.env.LIVE_MLB!=='1','Opt in to a real MLB source request');
  test.setTimeout(100000);
  await page.goto('/');
  await page.getByRole('textbox',{name:'Category request',exact:true}).fill('Highest OPS, minimum 1000 PAs, of all time');
  const responsePromise=page.waitForResponse(r=>r.url().endsWith('/api/lists/generate')&&r.request().method()==='POST',{timeout:70000});
  await page.getByRole('button',{name:'Build category',exact:true}).click();
  const response=await responsePromise;
  const body=await response.json();
  expect(response.ok(),JSON.stringify(body)).toBeTruthy();
  if(process.env.LIVE_UNCACHED==='1')expect(body.cached).not.toBe(true);
  expect(body.category.count).toBe(500);
  expect(body.category.query.career).toBe(true);
  expect(body.category.query.minPlateAppearances).toBe(1000);
  const source=new URL(body.category.source.urls[0]);
  expect(source.searchParams.get('stats')).toBe('career');
  expect(source.searchParams.get('playerPool')).toBe('ALL');
  await expect(page.locator('.selected-list')).toContainText(/OPS/i);
  await page.getByRole('combobox',{name:'Scoring limit',exact:true}).selectOption('250');
  await page.getByLabel('Your name',{exact:true}).fill('Historical OPS test');
  const createdPromise=page.waitForResponse(r=>r.url().endsWith('/api/games')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Create game',exact:true}).click();
  const created=await (await createdPromise).json();
  await expect(page.getByText('Game lobby',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Add local player',exact:true}).click();
  await page.getByLabel('Local player name',{exact:true}).fill('Local friend');
  await page.getByRole('button',{name:'Add local player',exact:true}).click();
  await page.getByRole('button',{name:'Start game',exact:true}).click();
  await expect(page.getByText('Game in progress',{exact:true})).toBeVisible();
  await page.getByRole('combobox').fill('Billy Hamilton');
  await expect(page.getByRole('option').filter({hasText:'115386'})).toContainText('Born 1866');
  await page.getByRole('option').filter({hasText:'115386'}).click();
  const guessPromise=page.waitForResponse(r=>r.url().endsWith('/actions')&&r.request().method()==='POST'&&r.request().postDataJSON().type==='guess');
  await page.getByRole('button',{name:'Submit guess',exact:true}).click();
  const guessed=await (await guessPromise).json();
  expect(guessed.result.guessedId).toBe('115386');
  expect(guessed.result.points).toBe(105);
  const ended=await request.post(`/api/games/${created.game.id}/actions`,{headers:{Authorization:`Bearer ${created.token}`},data:{type:'end',requestId:crypto.randomUUID(),expectedRevision:guessed.game.revision}});
  expect(ended.ok(),await ended.text()).toBeTruthy();
  const finished=await ended.json();
  expect(finished.game.answers.slice(0,6).map((e:any)=>[e.name,e.value])).toEqual([
    ['Josh Gibson',1.175],['Babe Ruth',1.164],['Ted Williams',1.116],
    ['Lou Gehrig',1.079],['Oscar Charleston',1.061],['Barry Bonds',1.051],
  ]);
  console.log(JSON.stringify({prompt:'Highest OPS, minimum 1000 PAs, of all time',researchStatus:response.status(),cached:body.cached??false,count:body.category.count,validation:body.category.validation,leaders:finished.game.answers.slice(0,6),roomUrl:page.url()}));
});

test('a new weighted formula builds a playable top 500', async ({ page, request }) => {
  test.skip(process.env.LIVE_MLB !== '1', 'Opt in to a real MLB source request');
  test.setTimeout(100000);
  const prompt = 'Most stolen bases minus 0.3 times caught stealing plus 0.1 times hit-by-pitches in 2024';
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Category request', exact: true }).fill(prompt);
  const built = page.waitForResponse(r => r.url().endsWith('/api/lists/generate') && r.request().method() === 'POST', { timeout: 70000 });
  await page.getByRole('button', { name: 'Build category', exact: true }).click();
  const response = await built;
  expect(response.ok(), `Generation HTTP ${response.status()}`).toBeTruthy();
  const body = await response.json();
  if (process.env.LIVE_UNCACHED === '1') expect(body.cached).not.toBe(true);
  expect(body.category.count).toBe(500);
  expect(body.category.validation.checkedPlayers).toBe(3);
  expect(body.category.entries).toBeUndefined();
  expect(body.category.source.urls.every((url: string) => !url.includes('/people/'))).toBe(true);
  await expect(page.locator('.selected-list')).toContainText(/0\.3 × caught stealing/);

  const independent = await request.get('https://statsapi.mlb.com/api/v1/stats?stats=season&group=hitting&season=2024&sportIds=1&gameType=R&playerPool=ALL&limit=1000');
  expect(independent.ok()).toBeTruthy();
  const season = (await independent.json()).stats[0];
  expect(season.splits.length).toBe(season.totalSplits);
  const ranked = season.splits.map(({ player, stat }: { player: { id: number; fullName: string }; stat: { stolenBases: number; caughtStealing: number; hitByPitch: number } }) => ({
    id: String(player.id), name: player.fullName, score: 10 * stat.stolenBases - 3 * stat.caughtStealing + stat.hitByPitch,
  })).sort((a: { score: number; name: string; id: string }, b: { score: number; name: string; id: string }) => b.score - a.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : Number(a.id) - Number(b.id)));
  const cutoff = ranked[499];
  const cutoffRank = ranked.findIndex((row: typeof cutoff) => row.score === cutoff.score) + 1;

  await page.getByRole('combobox', { name: 'Scoring limit', exact: true }).selectOption('500');
  await page.getByLabel('Your name', { exact: true }).fill('Formula verification');
  const created = page.waitForResponse(r => r.url().endsWith('/api/games') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Create game', exact: true }).click();
  const { game, token } = await (await created).json();
  await page.getByRole('button', { name: 'Add local player', exact: true }).click();
  await page.getByLabel('Local player name', { exact: true }).fill('Second seat');
  await page.getByRole('button', { name: 'Add local player', exact: true }).click();
  await page.getByRole('button', { name: 'Start game', exact: true }).click();
  await expect(page.getByText('Game in progress', { exact: true })).toBeVisible();
  const room = `/api/games/${game.id}`;
  const current = (await (await request.get(room)).json()).game;
  expect(current.answers).toBeUndefined();
  const scored = await request.post(`${room}/actions`, { headers: { Authorization: `Bearer ${token}` }, data: {
    type: 'guess', guess: cutoff.id, expectedRevision: current.revision, requestId: crypto.randomUUID(),
  } });
  expect(scored.ok()).toBeTruthy();
  const { result } = await scored.json();
  expect(result.value).toBe(cutoff.score / 10);
  expect(result.points).toBe(cutoffRank);
  console.log(JSON.stringify({ cached: body.cached ?? false, count: body.category.count, checkedPlayers: body.category.validation.checkedPlayers, sourceCount: season.totalSplits }));
});
