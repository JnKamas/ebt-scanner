const { test, expect, devices } = require('@playwright/test');
const { setup, fillLocation } = require('./fixtures.cjs');
const item = (text, score = 0.95) => ({ text, score, poly: [[10,10],[100,10],[100,30],[10,30]] });

async function ready(page, withLocation = true, preferences) {
  await setup(page, { preferences });
  await page.goto('/');
  if (withLocation) await fillLocation(page);
  await expect(page.locator('.ocr-progress')).toHaveCount(0);
}

async function attached(page) {
  await expect.poll(() => page.locator('video').evaluate(video => Boolean(video.srcObject))).toBe(true);
}

test('only explicit Scan opens the camera; both codes are captured in one session', async ({ page }) => {
  await ready(page, false);
  const scans = page.getByRole('button', { name: 'Scan', exact: true });
  await expect(scans).toHaveCount(1);
  await expect(page.getByRole('group', { name: 'Banknote denomination' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Printer code' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Serial number' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add note to queue' })).toHaveCount(0);
  for (const scan of await scans.all()) await expect(scan).toBeDisabled();
  await expect(page.getByText('Enter the country, postal code, and city before scanning.')).toBeVisible();
  await fillLocation(page);
  for (const name of ['Country', 'Postal code', 'City']) {
    const field = page.getByLabel(name, { exact: true });
    const value = await field.inputValue();
    await field.fill(' ');
    for (const scan of await scans.all()) await expect(scan).toBeDisabled();
    await field.fill(value);
  }
  for (const scan of await scans.all()) await expect(scan).toBeEnabled();
  await page.getByLabel('Comment').click();
  expect(await page.evaluate(() => window.cameraRequests)).toBe(0);
  await page.clock.install();
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  const scanner = page.getByRole('dialog', { name: 'Scan banknote with camera' });
  await expect(scanner.locator('video')).toBeVisible();
  await attached(page);
  await page.evaluate(value => {
    window.originalStream = document.querySelector('.camera-sheet video').srcObject;
    window.ocrItems = [value];
  }, { ...item('R00111'), poly: [[10, 10], [30, 10], [30, 100], [10, 100]] });
  const printerPhoto = scanner.getByRole('img', { name: 'Captured printer code' });
  await expect(printerPhoto).toBeVisible();
  await expect(scanner.getByText('R001I1', { exact: true })).toBeVisible();
  await expect(scanner.getByText('Scanning serial number', { exact: true })).toBeVisible();
  const [uprightWidth, uprightHeight] = await printerPhoto.evaluate(photo => {
    const { width, height } = photo.viewBox.baseVal;
    return [width, height];
  });
  expect(uprightWidth).toBeGreaterThanOrEqual(94);
  expect(uprightHeight).toBeLessThanOrEqual(26);
  expect(await scanner.locator('video').evaluate(video => video.srcObject === window.originalStream)).toBe(true);
  await expect(scanner.locator('.result-box')).toHaveCount(1);
  await scanner.getByRole('button', { name: '€50', exact: true }).click();
  await expect(scanner.getByRole('button', { name: '€50', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(printerPhoto).toBeVisible();
  await expect(page.getByText('OCR confidence', { exact: false })).toHaveCount(0);
  expect(await page.evaluate(() => window.cameraStops)).toBe(0);
  expect(await page.evaluate(() => ({
    rawPixels: window.lastOcrSources[0] instanceof ImageData,
    limitType: window.lastOcrParams.textDetLimitType,
    limitSideLen: window.lastOcrParams.textDetLimitSideLen,
  }))).toEqual({ rawPixels: true, limitType: 'max', limitSideLen: 1280 });
  await scanner.getByRole('button', { name: 'Edit comment', exact: true }).click();
  const commentEditor = page.getByRole('dialog', { name: 'Edit comment' });
  await commentEditor.getByLabel('Comment', { exact: true }).fill('Edited in the scanner');
  await page.evaluate(value => { window.ocrItems = [value]; }, item('X00000000002'));
  await page.clock.fastForward(16000);
  await expect(commentEditor).toBeVisible();
  await expect(page.locator('.camera-captures')).not.toContainText('X00000000002');
  await commentEditor.getByRole('button', { name: 'Save comment' }).click();
  await expect(scanner.getByText('Banknote queued. Scan the next banknote.')).toBeVisible();
  await expect(scanner.getByText('Scanning printer code', { exact: true })).toBeVisible();
  await expect(scanner.getByText('R001I1', { exact: true })).toBeVisible();
  await expect(scanner.getByText('X00000000002', { exact: true })).toBeVisible();
  await expect(printerPhoto).toBeVisible();
  await expect(scanner.getByRole('img', { name: 'Captured serial number' })).toBeVisible();
  expect(await scanner.locator('video').evaluate(video => video.srcObject === window.originalStream)).toBe(true);
  await page.evaluate(value => { window.ocrItems = [value]; }, item('R002A1'));
  await expect(scanner.getByText('Scanning serial number', { exact: true })).toBeVisible();
  await expect(scanner.getByText('R002A1', { exact: true })).toBeVisible();
  await expect(scanner.getByText('X00000000002', { exact: true })).toHaveCount(0);
  await expect(scanner.getByRole('img', { name: 'Captured serial number' })).toHaveCount(0);
  await scanner.getByRole('button', { name: 'Close camera' }).click();
  await page.getByRole('button', { name: /^Queue/ }).click();
  await expect(page.locator('.camera-sheet')).toHaveCount(0);
  await expect(page.locator('.note-list article')).toHaveCount(1);
  await expect(page.locator('.note-list')).toContainText('X00000000002');
  await expect(page.locator('.note-list article')).toContainText('€50');
  await expect(page.locator('.note-list article')).toContainText('Edited in the scanner');
  expect(await page.evaluate(() => window.cameraRequests)).toBe(1);
  expect(await page.evaluate(() => window.cameraStops)).toBe(1);
});

test('a complete scan continues automatically even when browser storage is blocked', async ({ page }) => {
  await ready(page, true, { 'ebt-web-queue': 'invalid saved queue' });
  await page.evaluate(value => { window.ocrItems = [value]; }, item('R001I1'));
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  const scanner = page.getByRole('dialog', { name: 'Scan banknote with camera' });
  await expect(scanner.getByText('Scanning serial number', { exact: true })).toBeVisible();
  await page.evaluate(value => { window.ocrItems = [value]; }, item('X00000000002'));
  await expect(scanner.getByText('Note held in this tab. Retry saving before closing.')).toBeVisible();
  await expect(scanner.getByText('Scanning printer code', { exact: true })).toBeVisible();
  await expect(scanner.getByRole('alert')).toContainText('New scans may only be in this open tab.');
  await expect(scanner.getByRole('button', { name: 'Next note' })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('ebt-web-queue'))).toBe('invalid saved queue');
  await scanner.getByRole('button', { name: 'Close camera' }).click();
  await page.getByRole('button', { name: /^Queue/ }).click();
  await expect(page.locator('.note-list article')).toHaveCount(1);
});

test('scanning the last missing printer code automatically queues a complete note', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await page.getByText('Enter codes manually', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Serial number' }).fill('X00000000002');
  await page.evaluate(value => { window.ocrItems = [value]; }, item('R001I1'));
  await page.getByRole('button', { name: 'Scan printer code', exact: true }).click();
  const scanner = page.getByRole('dialog', { name: 'Scan banknote with camera' });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ebt-web-queue')).map(({ serial, printerCode }) => ({ serial, printerCode })))).toEqual([
    { serial: 'X00000000002', printerCode: 'R001I1' },
  ]);
  await expect(scanner.getByText('Scanning printer code', { exact: true })).toBeVisible();
  await expect(scanner.getByText('Banknote queued. Scan the next banknote.')).toBeVisible();
  await page.evaluate(value => { window.ocrItems = [value]; }, item('R002A1'));
  await expect(scanner.getByText('Scanning serial number', { exact: true })).toBeVisible();
  await expect(scanner.getByText('R002A1', { exact: true })).toBeVisible();
  await page.evaluate(value => { window.ocrItems = [value]; }, item('X00000000011'));
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ebt-web-queue')).map(note => note.serial))).toEqual([
    'X00000000011', 'X00000000002',
  ]);
  await expect(scanner).toBeVisible();
  await expect(scanner.getByRole('button', { name: 'Next note' })).toHaveCount(0);
});

test.describe('iPhone layout', () => {
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  test.use(iphone);

  test('bottom navigation returns when the software keyboard closes while editing a comment', async ({ page }) => {
    await ready(page, false);
    const comment = page.getByLabel('Comment');
    const navigation = page.getByRole('navigation', { name: 'Main navigation', includeHidden: true });
    await expect(navigation).toBeVisible();
    await expect(navigation).toHaveCSS('position', 'static');
    const distanceFromBottom = () => navigation.evaluate(nav =>
      Math.abs(window.visualViewport.height - nav.getBoundingClientRect().bottom)
    );
    await expect.poll(distanceFromBottom).toBeLessThan(1);
    await comment.fill('Kaufland Danubia');
    await expect(navigation).toBeVisible();
    const shell = page.locator('.shell-iphone');

    await page.evaluate(() => {
      const viewport = window.visualViewport;
      Object.defineProperty(viewport, 'height', { configurable: true, value: document.documentElement.clientHeight - 300 });
      Object.defineProperty(viewport, 'offsetTop', { configurable: true, value: 110 });
      viewport.dispatchEvent(new Event('resize'));
    });
    await expect(navigation).toBeHidden();
    await expect(shell).toHaveCSS('top', '110px');

    await page.evaluate(() => {
      const viewport = window.visualViewport;
      Object.defineProperty(viewport, 'offsetTop', { configurable: true, value: 80 });
      viewport.dispatchEvent(new Event('scroll'));
    });
    await expect(shell).toHaveCSS('top', '80px');

    await page.evaluate(() => {
      const viewport = window.visualViewport;
      delete viewport.height;
      delete viewport.offsetTop;
      viewport.dispatchEvent(new Event('resize'));
    });
    await expect(comment).toBeFocused();
    await expect(comment).toHaveValue('Kaufland Danubia');
    await expect(navigation).toBeVisible();
    await expect.poll(() => shell.evaluate(element => element.style.top)).toBe('');
    await expect.poll(distanceFromBottom).toBeLessThan(1);
  });
});

test('low-confidence text and all-digit false matches never stop a live scan', async ({ page }) => {
  await ready(page);
  await page.clock.install();
  await page.evaluate(values => { window.ocrItems = values; }, [item('R001I1', 0.89), item('111111')]);
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.ocrPredictions)).toBeGreaterThan(1);
  await expect(page.getByRole('img', { name: 'Captured printer code' })).toHaveCount(0);
  await page.clock.fastForward(15000);
  const timeout = page.getByRole('dialog', { name: 'Scanning timed out' });
  await expect(timeout).toContainText('printer code');
  expect(await page.evaluate(() => window.cameraStops)).toBe(1);

  await page.evaluate(value => { window.ocrItems = [value]; }, item('R001I1'));
  await timeout.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('Scanning serial number', { exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Captured printer code' })).toBeVisible();
  await page.clock.fastForward(15000);
  await expect(timeout).toContainText('serial number');

  await timeout.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('Scanning serial number', { exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Captured printer code' })).toBeVisible();
  await page.evaluate(value => { window.ocrItems = [value]; }, item('X00000000002'));
  const scanner = page.getByRole('dialog', { name: 'Scan banknote with camera' });
  await expect(scanner.getByRole('button', { name: '€5', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(scanner.getByRole('status')).toContainText('Banknote queued. Scan the next banknote.');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ebt-web-queue')).map(({ serial, denomination }) => ({ serial, denomination })))).toEqual([
    { serial: 'X00000000002', denomination: '5' },
  ]);
});

test('missing frames still close the camera after 15 seconds', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { get: () => 0, configurable: true }));
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await attached(page);
  await page.clock.fastForward(14999);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.clock.fastForward(1);
  const timeout = page.getByRole('dialog', { name: 'Scanning timed out' });
  await expect(timeout).toContainText('The camera preview could not start');
  await expect(page.locator('.camera-sheet')).toHaveCount(0);
  await timeout.getByRole('button', { name: 'Close' }).click();
  await expect(timeout).toHaveCount(0);
  expect(await page.evaluate(() => window.cameraStops)).toBe(1);
});

test('failed video playback still closes the camera after 15 seconds', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => { HTMLMediaElement.prototype.play = async () => { throw new Error('playback blocked'); }; });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await attached(page);
  await page.clock.fastForward(15000);
  const timeout = page.getByRole('dialog', { name: 'Scanning timed out' });
  await expect(timeout).toContainText('The camera preview could not start');
  await expect(page.locator('.camera-sheet')).toHaveCount(0);
  await timeout.getByRole('button', { name: 'Close' }).click();
  await expect(timeout).toHaveCount(0);
});

test('failed frame pixel read still closes the camera after 15 seconds', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => { CanvasRenderingContext2D.prototype.getImageData = () => { throw new Error('pixel read failed'); }; });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('.camera-preview')).toHaveAttribute('aria-busy', 'false');
  await page.clock.fastForward(15000);
  const timeout = page.getByRole('dialog', { name: 'Scanning timed out' });
  await expect(timeout).toContainText('No valid banknote printer code');
  await expect(page.locator('.camera-sheet')).toHaveCount(0);
  await timeout.getByRole('button', { name: 'Close' }).click();
  await expect(timeout).toHaveCount(0);
});

test('camera acquisition shows a stable loading cover before the live view', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    const acquire = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async constraints => {
      await new Promise(resolve => { window.allowCamera = resolve; });
      return acquire(constraints);
    };
  });
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Preparing camera' })).toBeVisible();
  await expect(page.locator('.live-label')).toBeHidden();
  await expect(page.locator('.camera-frame')).toBeHidden();
  expect(await page.evaluate(() => window.ocrPredictions)).toBe(0);
  const before = await page.locator('.camera-preview').boundingBox();
  expect(await page.locator('.preview-loading').evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgb(16, 35, 49)');
  await page.evaluate(() => window.allowCamera());
  await expect(page.locator('.camera-preview')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.preview-loading')).toHaveCount(0);
  const after = await page.locator('.camera-preview').boundingBox();
  for (const dimension of ['x', 'y', 'width', 'height']) expect(Math.abs(before[dimension] - after[dimension])).toBeLessThan(2);
  await page.getByRole('button', { name: 'Close camera' }).click();
});

test('switching to a separately configured serial camera keeps both codes in the same panel', async ({ page }) => {
  await ready(page, true, { 'ebt-web-cameras': JSON.stringify({ printerCode: { deviceId: '' }, serial: { deviceId: 'serial-camera' } }) });
  await page.evaluate(() => {
    const acquire = navigator.mediaDevices.getUserMedia;
    let calls = 0;
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (++calls === 2) await new Promise(resolve => { window.allowNextCamera = resolve; });
      return acquire(constraints);
    };
  });
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await attached(page);
  await page.evaluate(value => {
    window.originalScanner = document.querySelector('.camera-sheet');
    window.ocrItems = [value];
  }, item('R00111'));
  await expect.poll(() => page.evaluate(() => Boolean(window.allowNextCamera))).toBe(true);
  await expect(page.locator('.preview-loading')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Captured printer code' })).toBeVisible();
  await page.evaluate(() => window.allowNextCamera());
  await expect(page.locator('.camera-preview')).toHaveAttribute('aria-busy', 'false');
  expect(await page.evaluate(() => window.originalScanner === document.querySelector('.camera-sheet'))).toBe(true);
  await page.getByRole('button', { name: 'Close camera' }).click();
});

test('closing the loading panel stops a camera granted after cancellation', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    const acquire = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async constraints => {
      await new Promise(resolve => { window.allowCamera = resolve; });
      return acquire(constraints);
    };
  });
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.locator('.preview-loading')).toBeVisible();
  await page.getByRole('button', { name: 'Close camera' }).click();
  await page.evaluate(() => window.allowCamera());
  await expect.poll(() => page.evaluate(() => window.cameraStops)).toBe(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('preview warmup does not consume any of the 15-second live scan window', async ({ page }) => {
  await ready(page);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.evaluate(() => {
    HTMLVideoElement.prototype.requestVideoFrameCallback = function(callback) {
      window.showReadyFrame = () => callback(performance.now(), {});
      return 1;
    };
  });
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.showReadyFrame))).toBe(true);
  await page.clock.fastForward(5000);
  await expect(page.locator('.preview-loading')).toBeVisible();
  await page.evaluate(() => window.showReadyFrame());
  await expect(page.locator('.camera-preview')).toHaveAttribute('aria-busy', 'false');
  await page.clock.fastForward(14999);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.clock.fastForward(1);
  await expect(page.getByRole('dialog', { name: 'Scan banknote with camera' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Scanning timed out' })).toBeVisible();
});

test('browsers without video-frame callbacks still reveal a usable preview', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = undefined; });
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect(page.locator('.camera-preview')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.preview-loading')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.ocrPredictions)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Close camera' }).click();
});
