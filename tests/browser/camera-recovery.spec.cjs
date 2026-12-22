const { test, expect } = require('@playwright/test');
const { setup, note, fillLocation, openManualCodes } = require('./fixtures.cjs');

const scan = page => page.getByRole('button', { name: 'Scan', exact: true });
const close = page => page.getByRole('button', { name: 'Close camera' }).click();
const show = (page, ...texts) => page.evaluate(values => {
  window.ocrItems = values.map(text => ({ text, score: 0.96, poly: [[10,10],[100,10],[100,30],[10,30]] }));
}, texts);

test('closing a stalled prediction allows immediate recognition in the new camera', async ({ page }) => {
  await setup(page);
  await page.addInitScript(() => {
    const Worker = window.Worker;
    window.instances = 0;
    window.Worker = class extends Worker {
      constructor(...args) { super(...args); this.instance = ++window.instances; }
      postMessage(message) {
        if (this.instance === 1 && message.type === 'predict') { window.stalled = true; return; }
        super.postMessage(message);
      }
    };
  });
  await page.goto('/');
  await fillLocation(page);
  await scan(page).click();
  await expect.poll(() => page.evaluate(() => window.stalled)).toBe(true);
  await close(page);
  await show(page, note.printerCode);
  await scan(page).click();
  await expect(page.getByText('Scanning serial number', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.instances)).toBe(2);
});

test('disabled reuse clears inherited code after reload, manual and edited duplicates are refused', async ({ page }) => {
  await setup(page);
  await page.goto('/');
  await fillLocation(page);
  await page.getByRole('checkbox', { name: 'Use this printer code for multiple notes' }).check();
  await scan(page).click();
  await show(page, note.printerCode);
  await expect(page.getByText('Scanning serial number', { exact: true })).toBeVisible();
  await show(page, note.serial);
  await expect(page.getByText(/Reusing R001A1/)).toBeVisible();
  await close(page);
  await page.reload();
  await page.getByRole('checkbox', { name: 'Use this printer code for multiple notes' }).uncheck();
  await openManualCodes(page);
  await expect(page.locator('#printer-code')).toHaveValue('');
  await page.locator('#printer-code').fill('R002A1');
  await page.locator('#serial-number').fill(note.serial);
  await page.getByText('Finish', { exact: true }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText(note.serial + ' is already queued as Banknote 1/1');
  await page.locator('#serial-number').fill('X00000000011');
  await page.getByText('Finish', { exact: true }).click();
  await page.getByRole('button', { name: 'Edit X00000000011' }).click();
  await page.getByLabel('Serial number', { exact: true }).fill(note.serial);
  await page.getByText('Save changes').click();
  await expect(page.locator('main').getByRole('alert')).toContainText(note.serial + ' is already queued as Banknote 2/2');
  await expect(page.locator('.note-list article')).toHaveCount(2);
});

test('two visible new serials wait for one, a queued serial does not mask a fresh one', async ({ page }) => {
  await setup(page, { notes: [note] });
  await page.goto('/');
  await fillLocation(page);
  await show(page, note.printerCode);
  await scan(page).click();
  await expect(page.getByText('Scanning serial number', { exact: true })).toBeVisible();
  await show(page, 'X00000000011', 'X00000000020');
  await expect(page.getByText(/More than one serial/)).toBeVisible();
  await show(page, note.serial, 'X00000000011');
  await expect(page.getByText('X00000000011', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ebt-web-queue')).length)).toBe(2);
});

test('scanner is modal, validates comments early and restores keyboard focus', async ({ page }) => {
  await setup(page);
  await page.goto('/');
  await fillLocation(page);
  await scan(page).focus();
  await scan(page).press('Enter');
  const dialog = page.locator('.camera-sheet');
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(el => el.matches(':modal'))).toBe(true);
  await page.getByRole('button', { name: 'Edit comment' }).click();
  await page.locator('#scanner-comment').fill('two\nlines');
  await expect(page.getByRole('button', { name: 'Save comment' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('#scanner-comment')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(scan(page)).toBeFocused();
});

test('manual entry is available before the recognition worker is ready', async ({ page }) => {
  await setup(page);
  await page.addInitScript(() => { window.Worker = class { postMessage() {} terminate() {} }; });
  await page.goto('/');
  await fillLocation(page);
  await expect(scan(page)).toBeDisabled();
  await page.getByRole('button', { name: 'Manual entry' }).click();
  await expect(page.locator('#serial-number')).toBeVisible();
  expect(await page.evaluate(() => window.cameraRequests)).toBe(0);
});
