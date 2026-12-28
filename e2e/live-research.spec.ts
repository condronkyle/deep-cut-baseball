import { expect, test } from '@playwright/test';
import type { CategoryMeta, GameResponse } from '../lib/types';

type BuiltCategory = { category: CategoryMeta & { entries?: unknown }; cached?: boolean };

test('a Retrosheet weighted formula builds a playable top 500 from season data', async ({ page, request }) => {
  const prompt = 'Most stolen bases minus 0.3 times caught stealing plus 0.1 times hit-by-pitches in 2026';
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Category request', exact: true }).fill(prompt);
  const built = page.waitForResponse(r => r.url().endsWith('/api/lists/generate') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Build category', exact: true }).click();
  const response = await built;
  expect(response.ok(), 'Retrosheet formula request succeeded').toBeTruthy();
  const { category } = await response.json() as BuiltCategory;
  expect(category.count).toBe(500);
  expect(category.entries).toBeUndefined();
  expect(category.validation.checkedPlayers).toBeGreaterThanOrEqual(500);
  expect(category.source.label).toBe('Retrosheet');
  expect(category.source.urls.some(url => new URL(url).hostname.endsWith('retrosheet.org'))).toBe(true);
  await expect(page.locator('.selected-list')).toContainText(/0\.3 × caught stealing/);

  const repeat = await request.post('/api/lists/generate', { data: { prompt } });
  expect(repeat.ok()).toBeTruthy();
  const cached = await repeat.json() as BuiltCategory;
  expect(cached.cached).toBe(true);
  expect(cached.category.id).toBe(category.id);

  await page.getByRole('combobox', { name: 'Scoring limit', exact: true }).selectOption('500');
  await page.getByLabel('Your name', { exact: true }).fill('Formula verification');
  const creation = page.waitForResponse(r => r.url().endsWith('/api/games') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Create game', exact: true }).click();
  const { game, token } = await (await creation).json() as GameResponse;
  expect(token).toBeTruthy();
  expect(game.answers).toBeUndefined();

  await page.getByRole('button', { name: 'Add local player', exact: true }).click();
  await page.getByLabel('Local player name', { exact: true }).fill('Second seat');
  await page.getByRole('button', { name: 'Add local player', exact: true }).click();
  await page.getByRole('button', { name: 'Start game', exact: true }).click();
  await expect(page.getByText('Game in progress', { exact: true })).toBeVisible();

  const room = '/api/games/' + game.id;
  const { game: duringPlay } = await (await request.get(room)).json() as GameResponse;
  expect(duringPlay.answers).toBeUndefined();
  const endResponse = await request.post(room + '/actions', {
    headers: { Authorization: 'Bearer ' + token },
    data: { type: 'end', expectedRevision: duringPlay.revision, requestId: crypto.randomUUID() },
  });
  expect(endResponse.ok()).toBeTruthy();
  const { game: finished } = await endResponse.json() as GameResponse;
  expect(finished.answers?.length).toBe(500);
  const cutoff = finished.answers?.at(-1);
  // Independently summed regular-season player lines from Retrosheet's 2026 batting CSV.
  expect({ value: cutoff?.value, rank: cutoff?.rank }).toEqual({ value: 0.2, rank: 479 });
});

test('dated team OPS uses Retrosheet and the retired all-time source is unavailable', async ({ request }) => {
  const modern = await request.post('/api/lists/generate', {
    data: { prompt: 'Highest Yankees OPS from 2000 to 2026 with at least 100 plate appearances' },
  });
  expect(modern.ok()).toBeTruthy();
  const { category } = await modern.json() as BuiltCategory;
  expect(category.source.label).toBe('Retrosheet');
  expect(category.title).toMatch(/OPS.*Yankees.*2000.*2026/i);
  expect(category.count).toBeGreaterThan(10);
  expect(category.count).toBeLessThan(500);
  expect(category.entries).toBeUndefined();

  const retired = await request.post('/api/lists/generate', {
    data: { prompt: 'Highest OPS, minimum 1000 PAs, of all time' },
  });
  expect(retired.status()).toBe(422);
  const error = await retired.json();
  expect(error.code).toBe('RETROSHEET_SCOPE_UNAVAILABLE');
  expect(error.error).toMatch(/2000/);
});
