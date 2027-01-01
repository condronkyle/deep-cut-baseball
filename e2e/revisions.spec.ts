import { expect, test, type Page } from '@playwright/test';
import { getBuiltinCategories } from '../lib/baseball.ts';
import type { GameResponse } from '../lib/types';

const readyCategories = getBuiltinCategories().filter(category =>
  category.source.label.includes('Baseball-Reference') || category.id === 'lowest-whip-2020-2026' || category.id === 'top-fwar-2020-2026');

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

const seasonWar = readyCategories.find(category => category.guessFormat === 'player-season')!;

test('the ready bWAR category accepts separate seasons for the same player', async ({ page, request }) => {
  await openReadyGame(page, seasonWar.title);
  const input = page.getByRole('combobox', { name: 'MLB player and season' });
  const submit = page.getByRole('button', { name: 'Submit guess', exact: true });
  const first = seasonWar.entries.find(entry => seasonWar.entries.some(other =>
    other.playerId === entry.playerId && other.season !== entry.season));
  const second = seasonWar.entries.find(entry => first && entry.playerId === first.playerId && entry.season !== first.season);
  if (!first || !second) throw new Error('The bWAR fixture must include two seasons for one player.');

  await input.fill(first.playerId);
  await expect(submit).toBeDisabled();
  const room = '/api/games/' + new URL(page.url()).searchParams.get('game');
  const getGame = async () => (await (await request.get(room)).json() as GameResponse).game;
  for (const [index, entry] of [first, second].entries()) {
    await input.fill(entry.playerId + ' ' + entry.season);
    await submit.click();
    await expect.poll(async () => (await getGame()).guesses.length).toBe(index + 1);
  }

  const game = await getGame();
  expect(game.category.count).toBe(500);
  expect(game.category.source.label).toMatch(/Baseball-Reference/);
  expect(game.answers).toBeUndefined();
  expect(game.guesses.map(({ guessedId, value, points, strike }) => ({ guessedId, value, points, strike }))).toEqual(
    [first, second].map(entry => ({
      guessedId: entry.playerId + ':' + entry.season,
      value: entry.value,
      points: entry.rank,
      strike: false,
    })),
  );

  await page.getByText('Host controls', { exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'End game', exact: true }).click();
  const results = page.getByRole('region', { name: 'Full leaderboard', exact: true });
  for (const [entry, owner] of [[first, 'Host'], [second, 'Guest']] as const) {
    const name = page.getByRole('cell', { name: entry.name + ' ' + entry.season, exact: true });
    await expect(results.getByRole('row').filter({ has: name }).getByRole('cell', { name: owner, exact: true })).toBeVisible();
  }
});

for (const category of readyCategories.filter(list => !list.guessFormat)) {
  test(category.title + ' scores the cutoff guess and keeps answers private', async ({ page, request }) => {
    const scoringLimit = [10, 25, 50, 100, 250, 500].findLast(limit => limit <= category.entries.length);
    if (!scoringLimit) throw new Error('The ready category must support a scoring limit.');
    const cutoff = category.entries.findLast(entry => entry.rank <= scoringLimit);
    if (!cutoff) throw new Error('The ready category must have a cutoff entry.');
    await openReadyGame(page, category.title, scoringLimit);
    await page.getByRole('combobox', { name: 'MLB player name' }).fill(cutoff.playerId);
    await page.getByRole('button', { name: 'Submit guess', exact: true }).click();

    const room = '/api/games/' + new URL(page.url()).searchParams.get('game');
    const getGame = async () => (await (await request.get(room)).json() as GameResponse).game;
    await expect.poll(async () => (await getGame()).guesses.length).toBe(1);
    const game = await getGame();
    expect(game.category.title).toBe(category.title);
    expect(game.category.count).toBe(category.entries.length);
    expect(game.scoringLimit).toBe(scoringLimit);
    expect(game.answers).toBeUndefined();
    const { value, points, strike } = game.guesses[0];
    expect({ value, points, strike }).toEqual({ value: cutoff.value, points: cutoff.rank, strike: false });
  });
}

async function openReadyGame(page: Page, title: string, scoringLimit = 500) {
  await page.goto('/');
  const category = page.getByRole('button', { name: title, exact: true });
  await expect(page.getByRole('button', { name: /^Show all \d+ categories$/ })).toBeVisible();
  if (!(await category.isVisible())) {
    await page.getByRole('button', { name: /^Show all \d+ categories$/ }).click();
  }
  await category.click();
  await page.getByRole('combobox', { name: 'Scoring limit', exact: true }).selectOption(String(scoringLimit));
  await page.getByLabel('Your name', { exact: true }).fill('Host');
  await page.getByRole('button', { name: 'Create game', exact: true }).click();
  await expect(page).toHaveURL(/\?game=/);
  await addLocalAndStart(page);
}

async function addLocalAndStart(page: Page) {
  await page.getByRole('button', { name: 'Add local player', exact: true }).click();
  await page.getByLabel('Local player name', { exact: true }).fill('Guest');
  await page.getByRole('button', { name: 'Add local player', exact: true }).click();
  await page.getByRole('button', { name: 'Start game', exact: true }).click();
  await expect(page.getByText('Game in progress', { exact: true })).toBeVisible();
}
