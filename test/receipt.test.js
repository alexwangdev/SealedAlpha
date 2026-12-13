import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createService, computeVerdict, issueStorageKey } from '../src/service.js';
import { STORIES } from '../src/demo.js';
import { buildReceipt } from '../src/receipt.js';
import { APP_VERSION } from '../src/version.js';

function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : undefined; },
    async set(k, v) { m.set(k, JSON.stringify(v)); },
  };
}

async function demo(story) {
  let t = 0;
  const store = memoryStore();
  const svc = createService({ store, now: () => new Date(Date.UTC(2026, 11, 13, 0, 0, t++)).toISOString() });
  await svc.loadDemo({ id: '101', key: 'SAG-1' }, 'viewer', STORIES[story]);
  return { svc, store, state: await store.get(issueStorageKey('101')) };
}

const receiptOf = (state) => buildReceipt({ issueKey: 'SAG-1', state, generatedAt: '2026-12-13T12:00:00.000Z' });
const pct = (x) => `${Math.round(x * 100)}%`;

describe('audit receipt', () => {
  test('version constant matches package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(APP_VERSION, pkg.version);
  });

  test('story A: numbers match the panel, FAIL, not sealed, checkpoint shown', async () => {
    const { svc, state } = await demo('A');
    const view = await svc.getView('101', 'viewer');
    const r = receiptOf(state);
    assert.match(r, /^# Sealed Alpha audit receipt — SAG-1/);
    assert.match(r, /\*\*200 logged tries\.\*\*/);
    assert.ok(r.includes(`Raw Sharpe ${view.verdict.rawSharpeAnn.toFixed(2)} vs luck threshold ${view.verdict.threshold.toFixed(2)}`));
    assert.ok(r.includes(`Confidence it beats luck: ${pct(view.verdict.confidence)} (needs ≥ 95%)`));
    assert.match(r, /Raw Sharpe 1\.85 vs luck threshold 2\.77/);
    assert.match(r, /Confidence it beats luck: 18%/);
    assert.match(r, /\*\*FAIL\*\*/);
    for (const reason of view.verdict.reasons) assert.ok(r.includes(reason), reason);
    assert.match(r, /NOT SEALED/);
    assert.match(r, /Checkpoint: after trial #100/);
    assert.match(r, /verified \(trials #101–#200/);
    assert.ok(r.includes(state.trials.chainHead));
    assert.match(r, /Overrides\n\nNone\./);
    assert.match(r, new RegExp(`Sealed Alpha ${APP_VERSION.replace(/\./g, '\\.')}`));
    assert.match(r, /Policy used: confidence ≥ 95% · trades ≥ 30 · observations ≥ 60/);
  });

  test('story B: PASS 96%, seal hash, date, holdout', async () => {
    const { state } = await demo('B');
    const r = receiptOf(state);
    assert.match(r, /\*\*PASS\*\*/);
    assert.match(r, /Confidence it beats luck: 96%/);
    assert.match(r, /SEALED — criteria fixed/);
    assert.ok(r.includes(`Seal hash (SHA-256): \`${state.seal.hash}\``));
    assert.ok(r.includes(`Sealed ${state.seal.sealedAt}`));
    assert.match(r, /Holdout Sharpe 1\.35/);
    assert.match(r, /genesis/);
  });

  test('story C (tampered): VOID and the changed fields', async () => {
    const { state } = await demo('C');
    const r = receiptOf(state);
    assert.match(r, /\*\*VOID\*\*/);
    assert.match(r, /SEAL BROKEN/);
    assert.match(r, /luck threshold — \(not computed: seal broken\)/);
    assert.match(r, /Parameters: sealed as `trend lookback=60 vol-target=10%`, now `trend lookback=45 vol-target=12%`/);
    assert.equal(computeVerdict(state).verdict, 'VOID');
  });

  test('override: who, why, when, hash; stale after a later trial', async () => {
    const { svc, store } = await demo('A');
    await svc.recordOverride('101', 'acct-bob', { reason: 'paper trade only,\nreview in 30 days' });
    let r = receiptOf(await store.get(issueStorageKey('101')));
    assert.match(r, /\*\*ACTIVE\*\* — verdict was FAIL; approved by Atlassian account acct-bob on 2026-12-13T/);
    assert.match(r, /Reason: paper trade only, review in 30 days\./);
    await svc.logTrial('101', 'acct-x', { params: 'p', dataWindow: 'w', sharpeAnn: 0.1, observations: 252, tradeCount: 40, costsIncluded: true });
    r = receiptOf(await store.get(issueStorageKey('101')));
    assert.match(r, /\*\*STALE\*\*/);
    assert.match(r, /201 logged tries/);
  });

  test('tampered stored trial shows as BROKEN', async () => {
    const { state } = await demo('A');
    state.trials.recent[0].params = 'rewritten';
    assert.match(receiptOf(state), /BROKEN at trial #101/);
  });

  test('empty record: no verdict, no crash', () => {
    const r = buildReceipt({
      issueKey: 'SAG-9',
      state: { trials: { count: 0, n: 0, mean: 0, m2: 0, best: null, recent: [], chainHead: '0'.repeat(64), baseHash: '0'.repeat(64), baseCount: 0 }, candidate: null, seal: null, sealHistory: [], holdout: null, override: null, overrideLog: [] },
      generatedAt: 'now',
    });
    assert.match(r, /0 logged tries/);
    assert.match(r, /No candidate recorded/);
  });

  test('the panel view carries the sealed-field changes for story C only', async () => {
    assert.deepEqual((await (await demo('A')).svc.getView('101', 'v')).sealChanges, []);
    const c = await (await demo('C')).svc.getView('101', 'v');
    assert.deepEqual(c.sealChanges.map((x) => x.field), ['params']);
  });
});
