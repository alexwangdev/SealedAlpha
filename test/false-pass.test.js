import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate } from '../scripts/false-pass.js';

test('false-pass simulation: deterministic, and logging every try is what stops luck', () => {
  const args = { n: 100, runs: 100, days: 252, seed: 5 };
  const r = simulate(args);
  assert.deepEqual(simulate(args), r);
  assert.ok(r.all.bar <= 0.02, `all logged: ${r.all.bar}`);
  assert.ok(r.winnerOnly.bar >= 0.9, `winner only: ${r.winnerOnly.bar}`);
  assert.ok(r.winnerOnly.pass <= r.winnerOnly.bar);
});
