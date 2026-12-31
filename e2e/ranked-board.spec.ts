import { expect, test, type Page } from '@playwright/test';
import type { GameResponse } from '../lib/types';

async function guess(page: Page, name: string) {
  const input = page.getByRole('combobox', { name: 'MLB player name' });
  await expect(input).toBeEnabled();
  await input.fill(name);
  await page.getByRole('button', { name: 'Submit guess', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Game log' })).toContainText(name);
}

test('the live Top 100 fills for both seats and keeps ownership after reload and finish', async ({ browser, request, page, baseURL }) => {
  const rows = Array.from({ length: 110 }, (_, index) => `Board fixture ${index + 1},${index === 1 ? 110 : 110 - index}`);
  const imported = await request.post('/api/lists/import', {
    data: { title: 'Ranked board fixture', csv: ['name,value', ...rows].join('\n') },
  });
  expect(imported.ok()).toBe(true);
  const { category } = await imported.json();
  const created = await request.post('/api/games', {
    data: { categoryId: category.id, name: 'Host', capacity: 2, scoringLimit: 50 },
  });
  expect(created.ok()).toBe(true);
  const { game, token } = await created.json() as GameResponse;
  const invite = '/?game=' + game.id;
  await page.addInitScript(({ room, seat }) => localStorage.setItem('deep-cut:room:' + room, seat!), { room: game.id, seat: token });
  const mobile = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const guest = await mobile.newPage();
    await Promise.all([page.goto(invite), guest.goto(invite)]);
    await guest.getByLabel('Your name', { exact: true }).fill('Guest');
    await guest.getByRole('button', { name: 'Join game', exact: true }).click();
    await page.getByRole('button', { name: 'Start game', exact: true }).click();

    const board = (client: Page) => client.getByRole('region', { name: 'Top 100', exact: true });
    await expect(board(page).locator('tbody tr')).toHaveCount(100);
    await expect(board(page)).toContainText('0 found');
    await expect(board(page)).not.toContainText('Board fixture 1');
    await expect(board(guest)).toBeVisible();

    await guess(page, 'Board fixture 1');
    await expect(board(guest).getByRole('row', { name: '1 Board fixture 1 Host', exact: true })).toBeVisible();
    await guess(guest, 'Board fixture 2');
    for (const client of [page, guest]) {
      await expect(board(client).getByRole('row', { name: '1 Board fixture 1 Host', exact: true })).toBeVisible();
      await expect(board(client).getByRole('row', { name: '1 Board fixture 2 Guest', exact: true })).toBeVisible();
      await expect(board(client)).toContainText('2 found');
    }

    await guess(page, 'Board fixture 100');
    await expect(board(guest).getByRole('row', { name: '100 Board fixture 100 Host', exact: true })).toBeVisible();
    await board(guest).getByRole('button', { name: 'Jump to rank 100', exact: true }).click();
    await expect(board(guest).getByRole('row', { name: '100 Board fixture 100 Host', exact: true })).toBeInViewport();
    await guess(guest, 'Board fixture 101');
    await expect(page.getByRole('region', { name: 'Game log' })).toContainText('Board fixture 101');
    await expect(board(page)).not.toContainText('Board fixture 101');
    await expect(board(page)).toContainText('3 found');

    await guest.reload();
    await expect(board(guest).getByRole('row', { name: '1 Board fixture 2 Guest', exact: true })).toBeVisible();
    await expect(board(guest)).toContainText('3 found');
    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const active = await request.get('/api/games/' + game.id);
    expect((await active.json() as GameResponse).game.answers).toBeUndefined();

    await page.getByText('Host controls', { exact: true }).click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'End game', exact: true }).click();
    const results = guest.getByRole('region', { name: 'Full leaderboard', exact: true });
    const resultRow = (name: string) => results.getByRole('row').filter({ has: guest.getByRole('cell', { name, exact: true }) });
    await expect(resultRow('Board fixture 1')).toContainText('Host');
    await expect(resultRow('Board fixture 2')).toContainText('Guest');
    await expect(resultRow('Board fixture 101')).toContainText('Guest');
    await expect(resultRow('Board fixture 3').getByRole('cell', { name: '—', exact: true })).toBeVisible();
  } finally {
    await mobile.close();
  }
});
