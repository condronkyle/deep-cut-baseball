import { expect, test, type Page } from '@playwright/test';

const namesakeList = [
  ['Billy Hamilton', '115386'],
  ['Billy Hamilton', '571740'],
  ['Albert Pujols', '405395'],
  ['Miguel Cabrera', '408234'],
  ['Mike Trout', '545361'],
  ['David Ortiz', '120074'],
  ['Nelson Cruz', '443558'],
  ['Giancarlo Stanton', '519317'],
  ['Alex Rodriguez', '121347'],
  ['Ichiro Suzuki', '400085'],
];
const csv = 'name,value,mlb_player_id\n' + namesakeList
  .map(([name, id], index) => name + ',' + (20 - index) + ',' + id).join('\n');

test('click and tap retain the chosen identity for two players with the same name', async ({ browser, request, baseURL }) => {
  const imported = await request.post('/api/lists/import', { data: { title: 'Namesake selection E2E', csv } });
  expect(imported.status(), await imported.text()).toBe(201);
  const { category } = await imported.json();

  const created = await request.post('/api/games', {
    data: { categoryId: category.id, name: 'Host', capacity: 2, scoringLimit: 10 },
  });
  expect(created.status(), await created.text()).toBe(201);
  const host = await created.json();
  const room = '/api/games/' + host.game.id;
  const joined = await request.post(room + '/join', { data: { name: 'Guest', requestId: crypto.randomUUID() } });
  expect(joined.ok(), await joined.text()).toBe(true);
  const guest = await joined.json();
  const started = await request.post(room + '/actions', {
    headers: { authorization: 'Bearer ' + host.token },
    data: { type: 'start', expectedRevision: guest.game.revision, requestId: crypto.randomUUID() },
  });
  expect(started.ok(), await started.text()).toBe(true);

  const desktop = await browser.newContext({ baseURL });
  const mobile = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const invite = '/?game=' + host.game.id;
    await desktop.addInitScript(({ key, token }) => localStorage.setItem(key, token), {
      key: 'deep-cut:room:' + host.game.id, token: host.token,
    });
    await mobile.addInitScript(({ key, token }) => localStorage.setItem(key, token), {
      key: 'deep-cut:room:' + host.game.id, token: guest.token,
    });
    const hostPage = await desktop.newPage();
    const guestPage = await mobile.newPage();
    await Promise.all([hostPage.goto(invite), guestPage.goto(invite)]);

    const hostGuess = hostPage.getByRole('combobox');
    await expect(hostGuess).toBeEnabled();
    await hostGuess.fill('Billy Ham');
    await hostPage.getByRole('option', { name: /Billy Hamilton.*Born 1866/ }).click();
    await expect(hostGuess).toHaveValue('Billy Hamilton');
    await expect(hostPage.getByText('Selected: Born 1866', { exact: false })).toBeVisible();
    await hostPage.getByRole('button', { name: 'Submit guess' }).click();
    await expect(hostPage.getByRole('listitem').filter({ hasText: 'Billy Hamilton' })).toContainText('Rank 1');

    const guestGuess = guestPage.getByRole('combobox');
    await expect(guestGuess).toBeEnabled();
    await guestGuess.fill('Billy Ham');
    await guestPage.getByRole('option', { name: /Billy Hamilton.*Born 1990/ }).tap();
    await expect(guestGuess).toHaveValue('Billy Hamilton');
    await expect(guestPage.getByText('Selected: Born 1990', { exact: false })).toBeVisible();
    await guestPage.getByRole('button', { name: 'Submit guess' }).tap();

    await expect(guestPage.locator('.game-log').getByText('Billy Hamilton', { exact: true })).toHaveCount(2);
    const state = await request.get(room).then(response => response.json());
    expect(state.game.guesses.map((guess: { guessedId: string }) => guess.guessedId)).toEqual(['115386', '571740']);
  } finally {
    await Promise.all([desktop.close(), mobile.close()]);
  }
});

test('a rank-101 foul tip leaves the host on two strikes and passes the turn', async ({ page, request }) => {
  const rankList = Array.from({ length: 111 }, (_, i) => 'Foul fixture ' + (i + 1) + ',' + (112 - i));
  const imported = await request.post('/api/lists/import', {
    data: { title: 'Foul tip E2E', csv: 'name,value\n' + rankList.join('\n') },
  });
  expect(imported.status(), await imported.text()).toBe(201);
  const { category } = await imported.json();
  const created = await request.post('/api/games', {
    data: { categoryId: category.id, name: 'Host', capacity: 2, scoringLimit: 100 },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { game, token } = await created.json();
  const room = '/api/games/' + game.id;
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), { key: 'deep-cut:room:' + game.id, value: token });
  await page.goto('/?game=' + game.id);
  await addLocalAndStart(page);

  for (const guess of ['First unlisted hitter', 'Foul fixture 1', 'Second unlisted hitter', 'Foul fixture 2', 'Foul fixture 101']) {
    await page.getByRole('combobox').fill(guess);
    await page.getByRole('button', { name: 'Submit guess', exact: true }).click();
    await expect(page.locator('.game-log')).toContainText(guess);
  }
  const foul = page.locator('.game-log li').first();
  await expect(foul).toContainText('Foul tip');
  await expect(foul).toContainText('Rank 101');
  const result = await request.get(room).then(response => response.json());
  expect(result.game.players[0]).toMatchObject({ score: 0, strikes: 2, eliminated: false });
  expect(result.game.currentPlayerId).toBe(result.game.players[1].id);
  expect(result.game.guesses.at(-1)).toMatchObject({ kind: 'foul-tip', rank: 101, points: 0, strike: false });
});

test('the ready total fWAR category accepts separate seasons for the same player', async ({ page, request }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Top 500 total fWAR seasons', exact: true }).click();
  await page.getByLabel('Scoring limit').selectOption('500');
  await page.getByLabel('Your name', { exact: true }).fill('Host');
  await page.getByRole('button', { name: 'Create game', exact: true }).click();
  await expect(page).toHaveURL(/\?game=/);
  await addLocalAndStart(page);
  const input = page.getByRole('combobox', { name: 'MLB player and season' });
  const submit = page.getByRole('button', { name: 'Submit guess', exact: true });
  await input.fill('Barry Bonds');
  await expect(submit).toBeDisabled();
  await input.fill('Barry Bonds 2004');
  await submit.click();
  await expect(page.locator('.game-log')).toContainText('Barry Bonds 2004');
  await input.fill('Barry Bon 2002');
  await page.getByRole('option', { name: 'Barry Bonds', exact: true }).click();
  await expect(input).toHaveValue('Barry Bonds 2002');
  await submit.click();
  await expect(page.locator('.game-log')).toContainText('Barry Bonds 2002');
  await input.fill('Jim Rice 1978');
  await submit.click();
  await expect(page.locator('.game-log')).toContainText('Jim Rice 1978');
  const roomId = new URL(page.url()).searchParams.get('game');
  const state = await request.get('/api/games/' + roomId).then(response => response.json());
  expect(state.game.category.count).toBe(500);
  expect(state.game.scoringLimit).toBe(500);
  expect(state.game.answers).toBeUndefined();
  const [first, second, third] = state.game.guesses;
  expect(third).toMatchObject({ name: 'Jim Rice 1978', value: 7.7, points: 483, strike: false });
  expect(first).toMatchObject({ name: 'Barry Bonds 2004', value: 11.9, strike: false });
  expect(second).toMatchObject({ name: 'Barry Bonds 2002', value: 12.7, strike: false });
  expect(second.guessedId).not.toBe(first.guessedId);
});

test('the ready career position-player WAR minus one-tenth of HR category scores the cutoff player', async ({ page, request }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Career Position-Player WAR − (HR × 0.1) through 2022', exact: true }).click();
  await page.getByLabel('Scoring limit').selectOption('500');
  await page.getByLabel('Your name', { exact: true }).fill('Host');
  await page.getByRole('button', { name: 'Create game', exact: true }).click();
  await expect(page).toHaveURL(/\?game=/);
  await addLocalAndStart(page);
  await page.getByRole('combobox', { name: 'MLB player' }).fill('Don Money');
  await page.getByRole('button', { name: 'Submit guess', exact: true }).click();
  await expect(page.locator('.game-log')).toContainText('Don Money');
  const roomId = new URL(page.url()).searchParams.get('game');
  const state = await request.get('/api/games/' + roomId).then(response => response.json());
  expect(state.game.category.count).toBe(500);
  expect(state.game.scoringLimit).toBe(500);
  expect(state.game.answers).toBeUndefined();
  expect(state.game.guesses[0]).toMatchObject({ name: 'Don Money', value: 18.9, points: 498, strike: false });
});

for (const title of ['The Free 90 Club (2017–2026)', '2026 WAR on Non-Playoff Teams (Nightly WAR)']) {
  test(title + ' opens a 500-entry game and keeps answers private', async ({ page, request }) => {
    await page.goto('/');
    await page.getByRole('button', { name: title, exact: true }).click();
    await page.getByLabel('Scoring limit').selectOption('500');
    await page.getByLabel('Your name', { exact: true }).fill('Host');
    await page.getByRole('button', { name: 'Create game', exact: true }).click();
    await expect(page).toHaveURL(/\?game=/);
    await addLocalAndStart(page);
    const roomId = new URL(page.url()).searchParams.get('game');
    const state = await request.get('/api/games/' + roomId).then(response => response.json());
    expect(state.game.category.title).toBe(title);
    expect(state.game.category.count).toBe(500);
    expect(state.game.scoringLimit).toBe(500);
    expect(state.game.answers).toBeUndefined();
    expect(state.game.category.entries).toBeUndefined();
  });
}

async function addLocalAndStart(page: Page) {
  await page.getByRole('button', { name: 'Add local player', exact: true }).click();
  await page.getByLabel('Local player name', { exact: true }).fill('Guest');
  await page.getByRole('button', { name: 'Add local player', exact: true }).click();
  await page.getByRole('button', { name: 'Start game', exact: true }).click();
  await expect(page.getByText('Game in progress', { exact: true })).toBeVisible();
}
