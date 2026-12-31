import {test,expect,type Page,type Browser,type APIRequestContext} from '@playwright/test';

const names=['Albert Pujols','Miguel Cabrera','Mike Trout','David Ortiz','Nelson Cruz','Giancarlo Stanton','Alex Rodriguez','Ichiro Suzuki','Adrian Beltré','Joey Votto','Mookie Betts','Aaron Judge'];
const ids=['405395','408234','545361','120074','443558','519317','121347','400085','134181','458015','605141','592450'];
const csv='name,value,mlb_player_id\n'+names.map((name,i)=>`${name},${120-i},${ids[i]}`).join('\n');

async function fixture(request:APIRequestContext){
  const r=await request.post('/api/lists/import',{data:{title:'E2E twelve-player list',csv}});
  expect(r.ok(),await r.text()).toBeTruthy();return (await r.json()).category;
}
async function createUI(page:Page,category:any,capacity=2){
  await page.goto('/');await expect(page.getByRole('heading',{name:'Find the deep cut.'})).toBeVisible();
  await expect(page.locator('.category-card')).toHaveCount(6);
  await page.getByText('Import a CSV',{exact:true}).click();
  await page.getByLabel('List title',{exact:true}).fill(category.title);
  if(capacity===3)await page.getByLabel('Upload a CSV file',{exact:true}).setInputFiles({name:'game.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
  else await page.getByLabel('CSV text',{exact:true}).fill(csv);
  await page.getByRole('button',{name:'Import list',exact:true}).click();
  await expect(page.locator('.selected-list')).toContainText(category.title);
  await page.getByLabel('Your name',{exact:true}).fill('Host');
  await page.getByRole('radio',{name:`${capacity} players`,exact:true}).check();
  await expect(page.getByLabel(`${capacity} players`,{exact:true})).toBeChecked();
  await expect(page.getByRole('combobox',{name:'Scoring limit',exact:true})).toHaveValue('10');
  await page.getByRole('button',{name:'Create game',exact:true}).click();
  await expect(page).toHaveURL(/\?game=/);await expect(page.getByText('Game lobby',{exact:true})).toBeVisible();
  return page.url();
}
async function submitJoinUI(page: Page, url: string, name: string) {
  await page.goto(url);
  await expect(page.getByText('Game lobby', { exact: true })).toBeVisible();
  const lobby = page.getByRole('region', { name: 'Players', exact: true });
  await lobby.getByLabel('Your name', { exact: true }).fill(name);
  await lobby.getByRole('button', { name: 'Join game', exact: true }).click();
}

async function joinUI(page: Page, url: string, name: string) {
  await submitJoinUI(page, url, name);
  await expect(page.getByText('Waiting for the host to start.', { exact: true })).toBeVisible();
}
async function guessUI(page:Page,name:string){
  const input=page.getByRole('combobox');await expect(input).toBeEnabled();await input.fill(name);
  const id = ids[names.indexOf(name)];
  const option = page.getByRole('option').filter({ hasText: new RegExp('\\bMLB ID ' + id + '\\b') });
  await expect(option).toBeVisible();
  const displayName = await option.locator('span').first().innerText();
  await option.click();
  await page.getByRole('button',{name:'Submit guess',exact:true}).click();
  await expect(page.locator('.game-log')).toContainText(displayName);
}

test('home is usable on a phone and ready/random categories work',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:390,height:844});await page.goto('/');
  await expect(page.getByRole('heading',{name:'Find the deep cut.'})).toBeVisible();
  await expect(page.locator('.category-card')).toHaveCount(6);
  const controlsText = await page.locator('.site-header, main.home-screen').evaluateAll(elements =>
    elements.map(element => (element as HTMLElement).innerText).join(' '));
  expect(controlsText.trim().split(/\s+/).length).toBeLessThanOrEqual(110);
  await expect(page.locator('.example-chip').first()).not.toBeVisible();
  await page.getByText('Examples & help',{exact:true}).click();
  await expect(page.locator('.example-chip').first()).toBeVisible();
  await page.getByText('Examples & help',{exact:true}).click();
  const before=await page.locator('.selected-list strong').innerText();await page.getByRole('button',{name:'Random pick',exact:true}).click();
  await expect(page.locator('.selected-list strong')).not.toHaveText(before);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
  await page.screenshot({path:'test-results/home-mobile.png',fullPage:true});expect(errors).toEqual([]);
});

test('the site visibly credits its data providers', async ({ page }) => {
  await page.goto('/');
  const credits = page.getByRole('contentinfo', { name: 'Data credits' });
  await expect(credits).toBeVisible();
  await expect(credits).toContainText('copyrighted by Retrosheet.');
  await expect(credits).toContainText('20 Sunset Rd., Newark, DE 19711.');
  await expect(credits.getByRole('link', { name: 'Baseball-Reference', exact: true })).toHaveAttribute('href', /baseball-reference\.com/);
  await expect(credits.getByRole('link', { name: 'SABR Lahman Baseball Database', exact: true })).toBeVisible();
  await expect(credits.getByRole('link', { name: 'Chadwick Register', exact: true })).toBeVisible();
});

test('rematching a retired category opens a current leaderboard', async ({ page }) => {
  const id = 'retired-category-fixture';
  const retired = {
    id: 'mlb-retired-fixture', title: 'Retired ranking fixture', count: 10, description: 'Fixture',
    source: { label: 'Previous source', urls: [], asOf: '2025-12-31' },
    validation: { status: 'verified', checkedPlayers: 10, notes: [] },
  };
  await page.route('**/api/games/' + id, route => route.fulfill({ json: {
    game: { id, status: 'finished', revision: 1, category: retired, players: [], currentPlayerId: null,
      hostPlayerId: 'host-fixture', capacity: 2, scoringLimit: 10, strikeLimit: 3, guesses: [],
      winnerIds: [], createdAt: '2025-12-31', answers: [] },
    you: null,
  } }));
  await page.goto('/?game=' + id);
  await page.getByRole('button', { name: 'Rematch', exact: true }).click();
  await expect(page.locator('.selected-list')).toBeVisible();
  await expect(page.getByRole('button', { name: retired.title, exact: true })).toHaveCount(0);
});

test('forms wait for hydration before accepting input',async({browser})=>{
  const context=await browser.newContext({javaScriptEnabled:false});
  try{
    const page=await context.newPage();
    await page.goto(process.env.BASE_URL??'http://127.0.0.1:4173');
    await expect(page.getByRole('textbox',{name:'Category request',exact:true})).toBeDisabled();
    await expect(page.getByLabel('Your name',{exact:true})).toBeDisabled();
  }finally{await context.close();}
});

test('direct game invites render the room before hydration', async ({ page, request }) => {
  const category = await fixture(request);
  const created = await request.post('/api/games', {
    data: { categoryId: category.id, name: 'Host', capacity: 2, scoringLimit: 10 },
  });
  expect(created.status()).toBe(201);
  const { game } = await created.json();
  const invite = `/?game=${game.id}`;

  const response = await request.get(invite);
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html.includes('id="game-setup"'), 'Invite HTML includes the home setup form').toBe(false);
  expect(html).toContain('Connecting to the room');

  await joinUI(page, invite, 'Guest');
});

for(const capacity of [2,3,4])test(`${capacity} isolated browsers complete a shared game and retain seats after refresh`,async({browser,request})=>{
  const category=await fixture(request);const contexts=await Promise.all(Array.from({length:capacity},()=>browser.newContext()));
  try{
    const pages=await Promise.all(contexts.map(c=>c.newPage()));const url=await createUI(pages[0],category,capacity);
    for(let i=1;i<capacity;i++)await joinUI(pages[i],url,`Guest ${i}`);
    await expect(pages[0].getByRole('button',{name:'Start game',exact:true})).toBeEnabled();await pages[0].getByRole('button',{name:'Start game',exact:true}).click();
    for(const page of pages)await expect(page.getByText('Game in progress',{exact:true})).toBeVisible();
    if (capacity === 2) {
      const board = pages[0].getByRole('region', { name: 'Top 12', exact: true });
      await expect(board.locator('tbody tr')).toHaveCount(12);
      await expect(board).toContainText('0 found');
    }
    await pages[1].reload();await expect(pages[1].getByText('Game in progress',{exact:true})).toBeVisible();
    for(let turn=0;turn<10;turn++)await guessUI(pages[turn%capacity],names[turn]);
    for(const page of pages)await expect(page.getByText('Game complete',{exact:true})).toBeVisible();
    const roomId=new URL(url).searchParams.get('game');const state=await request.get(`/api/games/${roomId}`).then(r=>r.json());
    expect(state.game.guesses).toHaveLength(10);expect(state.game.status).toBe('finished');expect(state.game.answers).toHaveLength(12);
    expect(state.game.players.map((p:any)=>p.score)).toEqual(capacity===2?[25,30]:capacity===3?[22,15,18]:[15,18,10,12]);
    await pages[0].screenshot({path:`test-results/finished-${capacity}-players.png`,fullPage:true});
    if(capacity===2){
      await pages[0].getByRole('button',{name:'Rematch',exact:true}).click();await expect(pages[0].locator('.selected-list')).toContainText(category.title);
      await pages[0].getByLabel('Your name',{exact:true}).fill('Host again');await pages[0].getByRole('button',{name:'Create game',exact:true}).click();
      await expect(pages[0].getByText('Game lobby',{exact:true})).toBeVisible();expect(pages[0].url()).not.toBe(url);
    }
  }finally{await Promise.all(contexts.map(c=>c.close()));}
});

test('a lost join response can be recovered after a full page reload',async({browser,request})=>{
  const category=await fixture(request),hostContext=await browser.newContext(),guestContext=await browser.newContext();
  try{
    const host=await hostContext.newPage(),guest=await guestContext.newPage();const url=await createUI(host,category);
    let committed=false;
    await guest.route('**/api/games/*/join',async route=>{const response=await route.fetch();expect(response.ok()).toBeTruthy();committed=true;await route.abort('failed');},{times:1});
    await submitJoinUI(guest, url, 'Reconnect');
    await expect.poll(()=>committed).toBe(true);await guest.reload();
    const recovery=guest.getByRole('button',{name:'Retry joining as Reconnect',exact:true});await expect(recovery).toBeVisible();await expect(recovery).toBeEnabled();await recovery.click();
    await expect(guest.getByText('Waiting for the host to start.',{exact:true})).toBeVisible();
    const roomId=new URL(url).searchParams.get('game');const state=await request.get(`/api/games/${roomId}`).then(r=>r.json());expect(state.game.players).toHaveLength(2);
  }finally{await hostContext.close();await guestContext.close();}
});

test('natural-language generation and unsupported filters have clear results',async({page})=>{
  await page.goto('/');await expect(page.locator('.category-card')).toHaveCount(6);await page.getByRole('textbox',{name:'Category request',exact:true}).fill('Most home runs since 2000');
  await page.getByRole('button',{name:'Build category',exact:true}).click();
  await expect(page.locator('.notice')).toContainText('Category ready.');
  await expect(page.locator('.selected-list')).toContainText(/home runs/i);
  await page.getByRole('textbox',{name:'Category request',exact:true}).fill('Top 500 MLB players with 500 home runs since 2000');
  await page.getByRole('button',{name:'Build category',exact:true}).click();
  await expect(page.locator('.notice.error')).toBeVisible();
});

test('spectators cannot act, offline clients reconnect, and missing games explain the error',async({browser,request,page})=>{
  const category=await fixture(request);const response=await request.post('/api/games',{data:{categoryId:category.id,name:'Host',capacity:2,scoringLimit:10}});const created=await response.json();
  await page.goto(`/?game=${created.game.id}`);await expect(page.getByRole('button',{name:'Join game',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Start game',exact:true})).toHaveCount(0);
  await page.context().setOffline(true);await expect(page.getByText('Reconnecting',{exact:true})).toBeVisible();
  await page.context().setOffline(false);await expect(page.getByText('Live',{exact:true})).toBeVisible();
  await page.goto('/?game=missing-room');await expect(page.locator('.notice.error')).toContainText('find this game');
});

test('pass-and-play handles strikes, duplicates, last-survivor turns and tied winners',async({page,request})=>{
  const category=await fixture(request),url=await createUI(page,category);
  await page.getByRole('button',{name:'Add local player',exact:true}).click();
  await page.getByLabel('Local player name',{exact:true}).fill('Local friend');await page.getByRole('button',{name:'Add local player',exact:true}).click();
  await page.getByRole('button',{name:'Start game',exact:true}).click();await expect(page.getByText('Game in progress',{exact:true})).toBeVisible();
  async function miss(name:string,finishes=false){const input=page.getByRole('combobox');await input.fill(name);await page.getByRole('button',{name:'Submit guess',exact:true}).click();if(finishes)await expect(page.getByText('Game complete',{exact:true})).toBeVisible();else await expect(input).toHaveValue('');await expect(page.locator('.game-log')).toContainText(name);}
  await miss('Mookie Betts');await miss('Aaron Judge');
  await page.getByRole('combobox').fill('Mookie Betts');await page.getByRole('button',{name:'Submit guess',exact:true}).click();
  await expect(page.locator('.notice.error')).toContainText('already been guessed');await expect(page.getByRole('combobox')).toHaveValue('Mookie Betts');
  await miss('Babe Ruth');await miss('Hank Aaron');await miss('Cy Young');
  await expect(page.getByText('Game in progress',{exact:true})).toBeVisible();await miss('Lou Gehrig',true);
  await expect(page.getByText('Game complete',{exact:true})).toBeVisible();
  const id=new URL(url).searchParams.get('game'),state=await request.get(`/api/games/${id}`).then(r=>r.json());
  expect(state.game.guesses).toHaveLength(6);expect(state.game.players.map((p:any)=>p.strikes)).toEqual([3,3]);expect(state.game.winnerIds).toHaveLength(2);
});
