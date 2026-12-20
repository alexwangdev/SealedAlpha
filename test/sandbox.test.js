import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { luckThreshold, deflatedSharpe } from '../src/engine/dsr.js';
import { canonicalJSON, sealedFields, sealHash, sha256Hex } from '../src/engine/ledger.js';
import { STORIES } from '../src/demo.js';

const html = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const engine = html.match(/<script id="engine">([\s\S]*?)<\/script>/)[1];
const page = new Function(`${engine}\nreturn { luckThreshold, confidence, SEALED_PLAN, SEALED_HASH };`)();

describe('sandbox page', () => {
  test('its copied math matches the engine across the whole input range', () => {
    for (const n of [1, 2, 3, 10, 41, 42, 200, 1000, 100000]) {
      assert.equal(page.luckThreshold(n, 1), luckThreshold(n, 1), `threshold N=${n}`);
      for (const sr of [-1, 0, 1.85, 1.9, 8]) {
        for (const t of [60, 252, 756, 10000]) {
          const want = deflatedSharpe({ srAnn: sr, sr0Ann: luckThreshold(n, 1), observations: t, skew: 0, kurtosis: 3 }).dsr;
          assert.ok(Math.abs(page.confidence(sr, page.luckThreshold(n, 1), t) - want) < 1e-12, `N=${n} SR=${sr} T=${t}`);
        }
      }
    }
  });

  test('the Fault Lab plan and hash are story B\'s real seal', () => {
    const b = STORIES.B(() => '2026-12-13T00:00:00.000Z');
    assert.equal(page.SEALED_PLAN, canonicalJSON(sealedFields(b.candidate)));
    assert.equal(page.SEALED_HASH, sealHash(b.candidate));
    assert.notEqual(sha256Hex(`${page.SEALED_PLAN} `), page.SEALED_HASH);
  });

  test('self-contained: loads nothing from elsewhere', () => {
    assert.doesNotMatch(html, /<link|<img|<iframe|\ssrc=|@import|url\(|fetch\(|XMLHttpRequest/i);
  });
});
