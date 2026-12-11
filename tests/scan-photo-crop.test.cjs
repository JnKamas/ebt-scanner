const { test } = require('node:test');
const assert = require('node:assert/strict');
const { photoCropBounds, cropScanPhoto } = require('./load-ts.cjs')('app/lib/scan-photo-crop.ts');

test('saved image bounds contain only recognized code boxes with a two-pixel border', () => {
  assert.deepEqual(photoCropBounds(1920, 1080, [{ x0: 100, y0: 200, x1: 240, y1: 230 }]), { x: 98, y: 198, width: 144, height: 34 });
  assert.deepEqual(photoCropBounds(1920, 1080, [{ x0: 100, y0: 200, x1: 140, y1: 230 }, { x0: 145, y0: 202, x1: 240, y1: 231 }]), { x: 98, y: 198, width: 144, height: 35 });
  assert.deepEqual(photoCropBounds(100, 50, [{ x0: 0, y0: 0, x1: 99, y1: 50 }]), { x: 0, y: 0, width: 100, height: 50 });
});

test('missing or invalid recognition boxes never fall back to retaining the whole image', () => {
  for (const boxes of [[], [{ x0: NaN, y0: 0, x1: 4, y1: 4 }], [{ x0: 4, y0: 4, x1: 3, y1: 8 }], [{ x0: 200, y0: 200, x1: 300, y1: 300 }]]) {
    assert.throws(() => photoCropBounds(100, 50, boxes));
  }
});

test('tilted code crops straighten the pixels and their highlight together', (t) => {
  const rotations = [];
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement() {
      return {
        getContext: () => ({ translate() {}, rotate: angle => rotations.push(angle), drawImage() {} }),
        toDataURL: () => 'data:image/jpeg;base64,',
      };
    },
  };
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });

  for (const angle of [Math.PI / 6, -Math.PI / 6]) {
    const poly = [[0, 0], [90, 0], [90, 20], [0, 20]].map(([x, y]) => [
      70 + x * Math.cos(angle) - y * Math.sin(angle),
      70 + x * Math.sin(angle) + y * Math.cos(angle),
    ]);
    const xs = poly.map(([x]) => x);
    const ys = poly.map(([, y]) => y);
    const result = cropScanPhoto({}, 240, 240, {
      value: 'R001A1', confidences: [0.95], polygons: [poly],
      boxes: [{ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }],
    });
    const [box] = result.boxes;
    assert.ok(Math.abs(rotations.at(-1) + angle) < 1e-8);
    assert.ok(Math.abs(box.x1 - box.x0 - 90) < 1e-8);
    assert.ok(Math.abs(box.y1 - box.y0 - 20) < 1e-8);
    assert.ok(result.width >= 94 && result.width <= 96);
    assert.ok(result.height >= 24 && result.height <= 26);
  }
  assert.equal(rotations.length, 2);
});
