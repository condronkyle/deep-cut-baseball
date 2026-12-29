import { expect, test } from '@playwright/test';

const email = 'player@example.test';
const account = { id: 'email-test-account', name: 'Returning player' };
const code = '012345';

test('email is the default sign-in method and keeps the invite URL', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/api/account', route => route.fulfill({ json: { account: null, emailSignIn: true } }));
  await page.route('**/api/account/email/request', async route => {
    expect(route.request().headers()['x-deepcut-account']).toBeUndefined();
    requests.push(route.request().postDataJSON().email);
    await route.fulfill({ json: { sent: true } });
  });
  await page.route('**/api/account/email/verify', async route => {
    const input = route.request().postDataJSON().code;
    expect(route.request().headers()['x-deepcut-account']).toBeUndefined();
    if (input !== code) {
      await route.fulfill({ status: 400, json: { code: 'invalid_email_code', error: 'That code is incorrect or expired. Try again or request a new one.' } });
      return;
    }
    await route.fulfill({ json: { account: { ...account, email } } });
  });

  await page.goto('/?game=test-email-invite&ref=invite');
  const invite = page.url();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await expect(dialog.getByRole('button', { name: 'Use an existing passkey' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Create account' })).toHaveCount(0);
  await dialog.getByLabel('Email address').fill(email);
  await dialog.getByRole('button', { name: 'Send code' }).click();

  const input = dialog.getByLabel('Sign-in code');
  await expect(input).toHaveAttribute('autocomplete', 'one-time-code');
  await input.fill('000000');
  await dialog.getByRole('button', { name: 'Verify code' }).click();
  await expect(dialog.getByRole('alert')).toContainText('That code is incorrect or expired.');
  await dialog.getByRole('button', { name: 'Resend code' }).click();
  await expect(input).toHaveValue('');
  await dialog.getByRole('button', { name: 'Change email' }).click();
  await expect(dialog.getByLabel('Email address')).toHaveValue(email);
  await dialog.getByRole('button', { name: 'Send code' }).click();
  await input.fill(code);
  await dialog.getByRole('button', { name: 'Verify code' }).click();
  await expect(page.getByRole('link', { name: 'My Games' })).toBeVisible();
  await expect(page).toHaveURL(invite);
  expect(requests).toEqual([email, email, email]);
});

test('an existing account adds email in My Games without changing its saved room', async ({ page }) => {
  const headers: Array<string | undefined> = [];
  await page.route('**/api/account', route => route.fulfill({ json: { account, emailSignIn: true } }));
  await page.route('**/api/account/games?*', route => route.fulfill({ json: {
    games: [{ id: 'saved-before-email', title: 'Previous game', status: 'lobby', updatedAt: '2026-12-29' }], nextOffset: null,
  } }));
  await page.route('**/api/account/email/request', async route => {
    headers.push(route.request().headers()['x-deepcut-account']);
    expect(route.request().postDataJSON()).toEqual({ email });
    await route.fulfill({ json: { sent: true } });
  });
  await page.route('**/api/account/email/verify', async route => {
    headers.push(route.request().headers()['x-deepcut-account']);
    expect(route.request().postDataJSON()).toEqual({ code });
    await route.fulfill({ json: { account: { ...account, email } } });
  });

  await page.goto('/?view=my-games');
  const savedRoom = page.getByRole('link', { name: 'Resume game' });
  await expect(savedRoom).toHaveAttribute('href', '/?game=saved-before-email');
  await page.getByRole('button', { name: 'Add email sign-in' }).click();
  const settings = page.getByRole('region', { name: 'Account settings' });
  await settings.getByLabel('Email address').fill(email);
  await settings.getByRole('button', { name: 'Send code' }).click();
  await settings.getByLabel('Sign-in code').fill(code);
  await settings.getByRole('button', { name: 'Verify code' }).click();
  await expect(settings.getByText(email, { exact: true })).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Add email sign-in' })).toHaveCount(0);
  await expect(savedRoom).toHaveAttribute('href', '/?game=saved-before-email');
  await expect(page).toHaveURL(/\?view=my-games$/);
  expect(headers).toEqual([account.id, account.id]);
});
