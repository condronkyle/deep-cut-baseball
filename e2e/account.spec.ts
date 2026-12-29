import { expect, test, type Page } from '@playwright/test';

async function authenticator(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send('WebAuthn.enable');
  const { authenticatorId } = await session.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  async function credentials() {
    return (await session.send('WebAuthn.getCredentials', { authenticatorId })).credentials;
  }
  return {
    credentials,
    add: (credential: Awaited<ReturnType<typeof credentials>>[number]) =>
      session.send('WebAuthn.addCredential', { authenticatorId, credential }),
    clear: () => session.send('WebAuthn.clearCredentials', { authenticatorId }),
  };
}

async function register(page: Page, name: string) {
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  const passkey = dialog.getByRole('button', { name: 'Use a passkey', exact: true });
  if (await passkey.isVisible()) await passkey.click();
  await dialog.getByRole('textbox', { name: 'Account name' }).fill(name);
  await dialog.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('link', { name: 'My Games' })).toBeVisible();
}

async function signIn(page: Page) {
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  const passkey = dialog.getByRole('button', { name: 'Use a passkey', exact: true });
  if (await passkey.isVisible()) await passkey.click();
  await dialog.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.getByRole('link', { name: 'My Games' })).toBeVisible();
}

test('a saved guest room resumes with host controls on a second browser', async ({ page, browser, baseURL }) => {
  const firstKey = await authenticator(page);
  await page.goto('/');
  await page.getByLabel('Your name', { exact: true }).fill('Home host');
  await page.getByRole('button', { name: 'Create game', exact: true }).click();
  const addLocal = page.getByRole('button', { name: 'Add local player', exact: true });
  await expect(addLocal).toBeEnabled();
  const invite = page.url();

  await register(page, 'Home host');
  await expect(page).toHaveURL(invite);
  await page.getByRole('link', { name: 'My Games' }).click();
  await page.getByRole('button', { name: 'Save games from this browser' }).click();
  await expect(page.getByRole('link', { name: 'Resume game' })).toBeVisible();

  const second = await browser.newContext({ baseURL });
  try {
    const secondPage = await second.newPage();
    const secondKey = await authenticator(secondPage);
    const [credential] = await firstKey.credentials();
    await secondKey.add(credential);
    await secondPage.goto(invite);
    await expect(secondPage.getByRole('button', { name: 'Add local player', exact: true })).toHaveCount(0);
    await signIn(secondPage);
    await expect(secondPage).toHaveURL(invite);
    await expect(secondPage.getByRole('button', { name: 'Add local player', exact: true })).toBeEnabled();

    await secondPage.getByRole('link', { name: 'My Games' }).click();
    const resume = secondPage.getByRole('link', { name: 'Resume game' });
    await expect(resume).toHaveAttribute('href', '/' + new URL(invite).search);
    await resume.click();
    await expect(secondPage.getByRole('button', { name: 'Add local player', exact: true })).toBeEnabled();
    await secondPage.getByRole('button', { name: 'Add local player', exact: true }).click();
    await secondPage.getByLabel('Local player name', { exact: true }).fill('Home visitor');
    await secondPage.getByRole('button', { name: 'Add local player', exact: true }).click();
    await secondPage.getByRole('button', { name: 'Start game', exact: true }).click();
    await expect(secondPage.getByText('Game in progress', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Resume game' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.goto(invite);
    await expect(page.getByText('Game in progress', { exact: true })).toBeVisible();
    await expect(page.getByText('Host controls', { exact: true })).toHaveCount(0);

    await secondPage.getByRole('link', { name: 'My Games' }).click();
    await secondKey.clear();
    await secondPage.getByRole('button', { name: 'Add a passkey', exact: true }).click();
    await expect(secondPage.getByRole('status').filter({ hasText: 'Passkey added' })).toBeVisible();
    await secondPage.getByRole('button', { name: 'Sign out', exact: true }).click();
    await secondPage.goto(invite);
    await signIn(secondPage);
    await expect(secondPage.getByText('Host controls', { exact: true })).toBeVisible();
    expect(await secondPage.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('deep-cut:room:')))).toEqual([]);
  } finally {
    await second.close();
  }
});

test('signed-in players create and join rooms without a local seat token', async ({ page, browser, baseURL }) => {
  await authenticator(page);
  await page.goto('/');
  await register(page, 'Signed-in host');
  await page.getByLabel('Your name', { exact: true }).fill('Signed-in host');
  await page.getByRole('button', { name: 'Create game', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add local player' })).toBeEnabled();
  const invite = page.url();
  const second = await browser.newContext({ baseURL });
  try {
    const secondPage = await second.newPage();
    await authenticator(secondPage);
    await secondPage.goto(invite);
    await register(secondPage, 'Signed-in visitor');
    await expect(secondPage).toHaveURL(invite);
    await secondPage.getByLabel('Your name', { exact: true }).fill('Signed-in visitor');
    await secondPage.getByRole('button', { name: 'Join game', exact: true }).click();
    await expect(secondPage.getByText('Waiting for the host to start.')).toBeVisible();
    await secondPage.reload();
    await expect(secondPage.getByText('Waiting for the host to start.')).toBeVisible();
    await page.getByRole('button', { name: 'Start game', exact: true }).click();
    await expect(secondPage.getByText('Game in progress', { exact: true })).toBeVisible();
    for (const current of [page, secondPage]) {
      expect(await current.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('deep-cut:room:')))).toEqual([]);
      await current.getByRole('link', { name: 'My Games' }).click();
      await expect(current.getByRole('link', { name: 'Resume game' })).toHaveCount(1);
    }
  } finally {
    await second.close();
  }
});

test('signing in does not discard an unconfirmed guest join', async ({ page, request }) => {
  await authenticator(page);
  const { categories } = await (await request.get('/api/catalog')).json();
  const created = await request.post('/api/games', {
    data: { categoryId: categories[0].id, name: 'Host', capacity: 2 },
  });
  expect(created.status()).toBe(201);
  const { game } = await created.json();
  await page.goto(`/?game=${game.id}`);
  await page.route('**/api/games/*/join', async (route) => {
    expect((await route.fetch()).ok()).toBeTruthy();
    await route.abort('failed');
  }, { times: 1 });
  await page.getByLabel('Your name', { exact: true }).fill('Guest visitor');
  await page.getByRole('button', { name: 'Join game', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry joining as Guest visitor' })).toBeVisible();
  await register(page, 'Guest visitor');
  await page.getByRole('button', { name: 'Retry joining as Guest visitor' }).click();
  await expect(page.getByText('Waiting for the host to start.')).toBeVisible();
  await expect(page.getByText('2 of 2 seats filled')).toBeVisible();
});

test('a passkey account keeps its room when it adds a username and password', async ({ page }) => {
  await authenticator(page);
  await page.goto('/');
  await register(page, 'Established player');
  await page.getByLabel('Your name', { exact: true }).fill('Established host');
  await page.getByRole('button', { name: 'Create game', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add local player', exact: true })).toBeEnabled();
  const invite = page.url();

  await page.getByRole('link', { name: 'My Games', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Resume game', exact: true })).toHaveAttribute('href', '/' + new URL(invite).search);
  await page.getByRole('button', { name: 'Add username and password', exact: true }).click();
  const settings = page.getByRole('region', { name: 'Account settings' });
  const username = 'legacy-' + crypto.randomUUID().slice(0, 8);
  const password = 'A fresh password for an existing account.';
  await settings.getByLabel('Username', { exact: true }).fill(username);
  await settings.getByLabel('Password', { exact: true }).fill(password);
  await settings.getByRole('button', { name: 'Save username and password', exact: true }).click();
  await expect(settings.getByText(username, { exact: true })).toBeVisible();
  await expect(settings.getByRole('heading', { name: 'Established player', exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Sign out', exact: true }).click();

  await page.goto(invite);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Username', { exact: true }).fill(username);
  await dialog.getByLabel('Password', { exact: true }).fill(password);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add local player', exact: true })).toBeEnabled();
  await expect(page).toHaveURL(invite);
});
