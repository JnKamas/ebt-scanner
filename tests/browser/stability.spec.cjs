const { test, expect } = require('@playwright/test');
const { setup, note, fillLocation, openManualCodes } = require('./fixtures.cjs');

const second = { ...note, id: 'two', serial: 'X00000000011' };
const other = { ...second, country: 'Austria', city: 'Vienna', postalCode: '1010' };
const queue = page => page.getByRole('button', { name: /^Queue/ }).click();
const submit = page => page.getByRole('button', { name: /^Submit queue/ });
const retry = page => page.getByRole('button', { name: /I checked EBT/ });
const queued = page => page.evaluate(() => JSON.parse(localStorage.getItem('ebt-web-queue')));
const answer = (route, ...results) => route.fulfill({ json: { results } });

async function open(page, notes = [note]) {
  await setup(page, { notes, signedIn: true });
  await page.goto('/');
  await queue(page);
  await expect(submit(page)).toBeEnabled();
}

test('storage recovery saves both in-memory entries and offers a private local export', async ({ page }) => {
  await setup(page);
  await page.goto('/');
  await fillLocation(page);
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    window.failSave = true;
    Storage.prototype.setItem = function(key, value) {
      if (window.failSave && key === 'ebt-web-queue') throw Error('full');
      original.call(this, key, value);
    };
  });
  for (const serial of [note.serial, second.serial]) {
    await openManualCodes(page);
    await page.locator('#printer-code').fill(note.printerCode);
    await page.locator('#serial-number').fill(serial);
    await page.getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(page.getByText('Export recovery copy')).toBeVisible();
    await page.getByRole('button', { name: 'Entry', exact: true }).click();
  }
  await expect(page.locator('main').getByRole('alert')).toContainText('2 unsaved notes');
  const download = page.waitForEvent('download');
  await page.getByText('Export recovery copy').click();
  const data = JSON.parse(await require('node:fs/promises').readFile(await (await download).path(), 'utf8'));
  expect(Object.keys(data).sort()).toEqual(['draft', 'notes', 'pendingIds']);
  expect(data.notes).toHaveLength(2);
  await page.evaluate(() => { window.failSave = false; });
  await page.getByText('Retry saving queue').click();
  await expect(page.getByText('Retry saving queue')).toHaveCount(0);
  await page.reload();
  await queue(page);
  await expect(page.locator('.note-list article')).toHaveCount(2);
});

test('second tab cannot acknowledge or edit a live submission but can edit a different location', async ({ page, context }) => {
  await open(page, [note, other]);
  const peer = await context.newPage();
  await open(peer, [note, other]);
  const request = new Promise(resolve => page.route('**/api/ebt/notes', route => resolve(route)));
  await submit(page).click();
  const route = await request;
  await expect(peer.getByRole('button', { name: 'Edit ' + note.serial })).toBeDisabled();
  await expect(peer.getByRole('button', { name: 'Remove ' + note.serial })).toBeDisabled();
  await expect(retry(peer)).toHaveCount(0);
  await peer.getByRole('button', { name: 'Edit ' + other.serial }).click();
  await peer.getByLabel('Comment', { exact: true }).fill('keep this edit');
  await peer.getByText('Save changes').click();
  await expect.poll(async () => (await queued(page))[1].comment).toBe('keep this edit');
  await route.abort();
  for (const tab of [peer, page]) await expect(retry(tab)).toBeVisible();
  await retry(peer).click();
  await expect(submit(page)).toBeEnabled();
  expect((await queued(page))[1].comment).toBe('keep this edit');
});

test('a late acceptance reconciles the queue without restoring a signed-out hit', async ({ page }) => {
  await open(page);
  const request = new Promise(resolve => page.route('**/api/ebt/notes', route => resolve(route)));
  let journeys = 0;
  await page.route('**/api/ebt/journey?*', route => { journeys++; return route.abort(); });
  await page.route('**/api/ebt/profile', route => route.fulfill({ json: { profile: null } }));
  await submit(page).click();
  const route = await request;
  await page.getByRole('button', { name: 'Profile' }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByLabel('Email')).toBeVisible();
  await answer(route, { id: note.id, result: { status: 1, billId: 42 } });
  await expect.poll(async () => (await queued(page)).length).toBe(0);
  await queue(page);
  await expect(page.locator('.submission-receipts')).toHaveCount(0);
  expect(journeys).toBe(0);
});

test('partial journeys retain names and real zeros and a subsequent unknown response removes the celebration', async ({ page }) => {
  await open(page, [note, other]);
  let attempt = 0;
  await page.route('**/api/ebt/notes', route => ++attempt === 1
    ? answer(route, { id: note.id, result: { status: 1, billId: 42 } })
    : route.fulfill({ status: 502, json: { error: 'gateway unavailable' } }));
  await page.route('**/api/ebt/journey?*', route => route.fulfill({ json: { journey: {
    total_days: 0, total_km: null, steps: [{ user_name: 'OnlyPartner', step_id: 0 }],
  } } }));
  await submit(page).click();
  await expect(page.getByRole('heading', { name: 'Hit with OnlyPartner!' })).toBeVisible();
  await expect(page.locator('.journey-totals')).toHaveText('0 days · Distance unavailable');
  await expect(page.getByText('Refresh journey')).toBeVisible();
  await submit(page).click();
  await expect(retry(page)).toBeVisible();
  await expect(page.locator('.submission-receipts')).toHaveCount(0);
  await page.reload();
  await queue(page);
  await expect(retry(page)).toBeVisible();
  await expect(submit(page)).toBeDisabled();
});

test('an unknown result does not claim zero hits or lock the known rejection', async ({ page }) => {
  await open(page, [note, second]);
  await page.route('**/api/ebt/notes', route => answer(route,
    { id: note.id, result: null }, { id: second.id, result: { status: 16 } }));
  await submit(page).click();
  await expect(retry(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Submission not fully confirmed' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit ' + second.serial })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Edit ' + note.serial })).toBeDisabled();
});

test('choose a second city without removing a rejected note from the first', async ({ page }) => {
  await open(page, [note, other]);
  const sent = [];
  await page.route('**/api/ebt/notes', route => {
    const [{ id }] = route.request().postDataJSON().notes;
    sent.push(id);
    return answer(route, { id, result: { status: id === note.id ? 8 : 0 } });
  });
  await submit(page).click();
  await expect(page.getByText('Check the serial number.')).toBeVisible();
  await page.getByLabel('Submission location').selectOption({ index: 1 });
  await expect(page.locator('.batch-details').first()).toContainText('€20 · Vienna · 1010');
  await submit(page).click();
  await expect(page.locator('.note-list article')).toHaveCount(1);
  expect(sent).toEqual(['one', 'two']);
  expect(await queued(page)).toEqual([note]);
});

test('an expired profile returns to sign-in and keeps the local queue', async ({ page }) => {
  await open(page);
  await page.route('**/api/ebt/profile', route => route.fulfill({ status: 401, json: { error: 'expired' } }));
  await page.getByRole('button', { name: 'Profile' }).click();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('session expired');
  expect(await queued(page)).toEqual([note]);
});

test('a sign-in cannot fill a partial address with a postcode from another city', async ({ page }) => {
  await setup(page);
  await page.route('**/api/ebt/login', route => route.fulfill({ json: { account: {
    username: 'TestTracker', my_city: 'Bratislava', my_country: 'Slovakia', my_zip: '81101',
  } } }));
  await page.goto('/');
  await page.getByLabel('City', { exact: true }).fill('Berlin');
  await page.getByLabel('Country', { exact: true }).fill('Germany');
  await page.getByRole('button', { name: 'Profile' }).click();
  await page.getByLabel('Email').fill('fake@example.org');
  await page.getByLabel('Password', { exact: true }).fill('fake');
  await page.getByRole('button', { name: 'Sign in to EuroBillTracker' }).click();
  await expect(page.locator('.account-card')).toBeVisible();
  await page.getByRole('button', { name: 'Entry', exact: true }).click();
  await expect(page.getByLabel('Postal code', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('City', { exact: true })).toHaveValue('Berlin');
  const useAddress = page.getByRole('button', { name: /Use EBT address · 81101 Bratislava, Slovakia/ });
  await useAddress.click();
  await expect(page.getByLabel('Country', { exact: true })).toHaveValue('Slovakia');
  await expect(page.getByLabel('City', { exact: true })).toHaveValue('Bratislava');
  await expect(page.getByLabel('Postal code', { exact: true })).toHaveValue('81101');
  await expect(useAddress).toHaveCount(0);
});

test('a stale editor cannot replace a newer version saved in another tab', async ({ page, context }) => {
  await open(page);
  const peer = await context.newPage();
  await open(peer);
  for (const tab of [page, peer]) {
    await tab.getByRole('button', { name: 'Edit ' + note.serial }).click();
  }
  await peer.getByLabel('Comment', { exact: true }).fill('unsaved draft');
  await page.getByLabel('Comment', { exact: true }).fill('first save');
  await peer.evaluate(() => {
    window.addEventListener('storage', event => { if (event.key === 'ebt-web-queue') window.queueChanged = true; });
  });
  await page.getByText('Save changes').click();
  await expect.poll(() => peer.evaluate(() => window.queueChanged)).toBe(true);
  await peer.getByText('Save changes').click();
  await expect(peer.getByText(/banknote changed in another tab/)).toBeVisible();
  await expect(peer.getByLabel('Comment', { exact: true })).toHaveValue('unsaved draft');
  expect((await queued(peer))[0].comment).toBe('first save');
});

test('missing durations sort last, including after a true same-day hit', async ({ page }) => {
  await open(page, [note, second]);
  await page.route('**/api/ebt/notes', route => answer(route,
    { id: note.id, result: { status: 1, billId: 1 } }, { id: second.id, result: { status: 1, billId: 2 } }));
  await page.route('**/api/ebt/journey?*', route => {
    const known = route.request().url().endsWith('id=2');
    return route.fulfill({ json: { journey: { total_days: known ? 0 : null, total_km: 0,
      steps: [{ user_name: known ? 'Anna' : 'Ben', step_id: 0 }, { user_name: 'TestTracker', step_id: 1, hit_km: 0, hit_days: 0 }] } } });
  });
  await submit(page).click();
  await expect(page.getByRole('heading', { name: 'Hits with Anna and Ben!' })).toBeVisible();
  await expect(page.locator('.journey-totals')).toHaveText(['0 days · 0 km', 'Time unavailable · 0 km']);
});
