const { test, expect, devices } = require('@playwright/test');
const { setup, note, fillLocation } = require('./fixtures.cjs');

test('a comment suggestion applies when touch release is retargeted and click is missing', async ({ page }) => {
  await setup(page, { signedIn: true });
  await page.route('**/api/ebt/suggestions?kind=comments&*', route => route.fulfill({
    json: { data: [{ comment: 'Café', amount: 3 }] },
  }));
  await page.goto('/');
  await fillLocation(page);
  const comment = page.locator('#entry-comment');
  await comment.focus();
  await page.getByRole('button', { name: /Café/ }).evaluate(button => {
    const field = document.activeElement;
    const list = button.closest('.field-suggestions');
    const bounds = button.getBoundingClientRect();
    const touch = { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7,
      button: 0, isPrimary: true, clientX: bounds.left + bounds.width / 2,
      clientY: bounds.top + bounds.height / 2 };
    button.dispatchEvent(new PointerEvent('pointerdown', touch));
    field.blur();
    list.dispatchEvent(new PointerEvent('pointerup', touch));
  });
  await expect(comment).toHaveValue('Café');
});

test('the latest comment reaches EBT when Scan opens immediately after selecting the suggestion', async ({ page }) => {
  await setup(page, { signedIn: true });
  await page.route('**/api/ebt/suggestions?kind=comments&*', route => route.fulfill({
    json: { data: [{ comment: 'Café & bakery', amount: 3 }] },
  }));
  await page.route('**/api/ebt/notes', route => {
    const [submitted] = route.request().postDataJSON().notes;
    return route.fulfill({ json: { results: [{ id: submitted.id, result: { status: 1, billId: 42 } }] } });
  });
  await page.goto('/');
  await fillLocation(page);
  await page.locator('#entry-comment').fill('Café');
  await expect(page.getByRole('button', { name: 'Scan', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: /Café & bakery/ }).evaluate(suggestion => {
    suggestion.click();
    document.querySelector('.entry-panel .entry-scan').click();
  });
  await page.getByRole('button', { name: 'Enter codes manually', exact: true }).click();
  await page.getByRole('button', { name: '€20', exact: true }).click();
  await page.locator('#printer-code').fill(note.printerCode);
  await page.locator('#serial-number').fill(note.serial);
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  const [submission] = await Promise.all([
    page.waitForRequest(request => request.url().endsWith('/api/ebt/notes') && request.method() === 'POST'),
    page.getByRole('button', { name: 'Submit queue (1)' }).click(),
  ]);
  expect(submission.postDataJSON().notes[0].comment).toBe('Café & bakery');
});

test.describe('frequent comments on a phone', () => {
  const { defaultBrowserType, ...phone } = devices['iPhone 13'];
  test.use(phone);

  async function showComments(page, reuse, comments) {
    await setup(page, { signedIn: true, preferences: { 'ebt-web-reuse-printer-code': String(reuse) } });
    await page.route('**/api/ebt/suggestions?kind=comments&*', route => route.fulfill({
      json: { data: comments.map(comment => ({ comment, amount: 3 })) },
    }));
    // The session request starts after the saved draft has been restored.
    // Wait for the signed-in form before typing into the server-rendered fields.
    const session = page.waitForResponse(response => response.url().endsWith('/api/ebt/session'));
    await page.goto('/');
    await (await session).finished();
    await fillLocation(page);
    await expect(page.getByRole('button', { name: 'Scan', exact: true })).toBeEnabled();
    await page.locator('#entry-comment').tap();
  }

  for (const enabled of [false, true]) {
    test(`tapping a frequent comment leaves printer reuse ${enabled ? 'on' : 'off'} until explicitly changed`, async ({ page }) => {
      await showComments(page, enabled, ['Café', 'Corner shop']);
      const reuse = page.getByRole('checkbox', { name: 'Use this printer code for multiple notes' });
      await expect(reuse).toBeChecked({ checked: enabled });
      await page.getByRole('button', { name: /Café/ }).tap();
      await expect(page.locator('#entry-comment')).toHaveValue('Café');
      await expect(page.getByRole('list', { name: 'Comment suggestions' })).toHaveCount(0);
      await expect(reuse).toBeChecked({ checked: enabled });
      await page.reload();
      await expect(page.locator('#entry-comment')).toHaveValue('Café');
      await expect(reuse).toBeChecked({ checked: enabled });
      await reuse.tap();
      await expect(reuse).toBeChecked({ checked: !enabled });
    });
  }

  test('tapping a lower suggestion cannot open the camera underneath it', async ({ page }) => {
    const third = 'ATM round the corner from the supermarket';
    await showComments(page, false, ['Supermarket with a little room', 'Corner shop down the street', third]);
    const scan = page.getByRole('button', { name: 'Scan', exact: true });
    await scan.evaluate(button => {
      window.scanClicks = 0;
      button.addEventListener('click', () => window.scanClicks++);
    });
    await page.getByRole('button', { name: /ATM round/ }).tap({ position: { x: 70, y: 12 } });
    await expect(page.locator('#entry-comment')).toHaveValue(third);
    expect(await page.evaluate(() => window.scanClicks)).toBe(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => window.cameraRequests)).toBe(0);
  });
});
