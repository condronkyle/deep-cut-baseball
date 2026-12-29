import { expect, test } from '@playwright/test';

test('a username and password resume the host seat from an independent browser', async ({ page, browser, baseURL }) => {
  const username = 'host-' + crypto.randomUUID().slice(0, 8);
  const password = '  Local passphrase with meaningful spaces.  ';
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Username', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Email address', { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('Password', { exact: true })).toHaveAttribute('autocomplete', 'current-password');
  await dialog.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(dialog.getByLabel('Password', { exact: true })).toHaveAttribute('autocomplete', 'new-password');
  await dialog.getByLabel('Username', { exact: true }).fill(username);
  await dialog.getByLabel('Password', { exact: true }).fill(password);
  await dialog.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('link', { name: 'My Games', exact: true })).toBeVisible();

  await page.getByLabel('Your name', { exact: true }).fill('Home host');
  await page.getByRole('button', { name: 'Create game', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add local player', exact: true })).toBeEnabled();
  const invite = page.url() + '&ref=invite';

  const second = await browser.newContext({ baseURL });
  try {
    const secondPage = await second.newPage();
    await secondPage.goto(invite);
    await expect(secondPage.getByText('Game lobby', { exact: true })).toBeVisible();
    await expect(secondPage.getByRole('button', { name: 'Add local player', exact: true })).toHaveCount(0);
    await secondPage.getByRole('button', { name: 'Sign in', exact: true }).click();
    const secondDialog = secondPage.getByRole('dialog');
    await secondDialog.getByLabel('Username', { exact: true }).fill(username.toUpperCase());
    await secondDialog.getByLabel('Password', { exact: true }).fill(password);
    await secondDialog.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(secondPage).toHaveURL(invite);
    await expect(secondPage.getByRole('button', { name: 'Add local player', exact: true })).toBeEnabled();
    expect(await secondPage.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('deep-cut:room:')))).toEqual([]);
    await secondPage.getByRole('link', { name: 'My Games', exact: true }).click();
    await expect(secondPage.getByRole('link', { name: 'Resume game', exact: true })).toHaveAttribute('href', '/' + new URL(page.url()).search);
  } finally {
    await second.close();
  }
});
