const { test } = require('node:test');
const assert = require('node:assert/strict');
const { knownNoInsertion, matchResults } = require('./load-ts.cjs')('app/lib/submission.ts');
const batch = [{ id: 'first' }, { id: 'second' }];

test('JSON proxy failures stay uncertain, validation before sending is safe to retry', () => {
  for (const code of [200, 409, 500, 502, 503, 504]) assert(!knownNoInsertion(code, { error: 'unexpected' }));
  assert(knownNoInsertion(409, { code: 'session_changed', error: 'changed' }));
  assert(knownNoInsertion(503, { outcome: 'not_sent' }));
  assert(knownNoInsertion(400, { error: 'validation' }));
  assert(!knownNoInsertion(400, { error: 'validation', outcome: 'unknown' }));
});

test('only one result per original note ID can resolve a batch', () => {
  const first = { id: 'first', result: { status: 0 } };
  const second = { id: 'second', result: { status: '1' } };
  for (const data of [null, {}, [], [first], [first, first], [second, { ...first, id: 'other' }], [first, second, first]]) {
    assert.throws(() => matchResults(batch, data));
  }
  assert.deepEqual(matchResults(batch, [second, first]).map(row => row.result.status), [0, 1]);
  assert.equal(matchResults(batch, [first, { ...second, result: { status: null } }])[1].result, null);
});
