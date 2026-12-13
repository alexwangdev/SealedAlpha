import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  createService, registerRow, sortRegister, auditChains, issueStorageKey, INDEX_KEY,
} from '../src/service.js';
import { STORIES } from '../src/demo.js';
import { thresholdExplorer, luckThreshold, EXPLORER_NS } from '../src/engine/dsr.js';
import { visibleIssues } from '../src/register.js';

const near = (a, e, tol) => assert.ok(Math.abs(a - e) <= tol, `expected ~${e}, got ${a}`);

function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : undefined; },
    async set(k, v) { m.set(k, JSON.stringify(v)); },
    raw: m,
  };
}

function setup() {
  let t = 0;
  const store = memoryStore();
  const svc = createService({ store, now: () => new Date(Date.UTC(2026, 11, 13, 0, 0, t++)).toISOString() });
  return { store, svc };
}

async function loadThreeDemos(svc) {
  await svc.loadDemo({ id: '101', key: 'SAG-1' }, 'viewer', STORIES.A);
  await svc.loadDemo({ id: '102', key: 'SAG-2' }, 'viewer', STORIES.B);
  await svc.loadDemo({ id: '103', key: 'SAG-3' }, 'viewer', STORIES.C);
}

describe('register', () => {
  test('index records the issue key so the register can link to it', async () => {
    const { store, svc } = setup();
    await loadThreeDemos(svc);
    const index = await store.get(INDEX_KEY);
    assert.deepEqual(Object.keys(index).sort(), ['101', '102', '103']);
    assert.equal(index['101'].issueKey, 'SAG-1');
  });

  test('a bare issue id still works and keeps an earlier key', async () => {
    const { store, svc } = setup();
    await svc.loadDemo({ id: '101', key: 'SAG-1' }, 'viewer', STORIES.A);
    await svc.logTrial('101', 'acct-x', { params: 'p', dataWindow: 'w', sharpeAnn: 0.1, observations: 252, tradeCount: 50, costsIncluded: true });
    assert.equal((await store.get(INDEX_KEY))['101'].issueKey, 'SAG-1');
  });

  test('rows match the panel view exactly for stories A, B, C', async () => {
    const { svc } = setup();
    await loadThreeDemos(svc);
    const rows = await svc.register([{ id: '101', key: 'SAG-1' }, { id: '102', key: 'SAG-2' }, { id: '103', key: 'SAG-3' }]);
    for (const [id, key] of [['101', 'SAG-1'], ['102', 'SAG-2'], ['103', 'SAG-3']]) {
      const view = await svc.getView(id, 'viewer');
      const row = rows.find((r) => r.issueKey === key);
      assert.equal(row.tries, view.trials.count);
      assert.equal(row.verdict, view.verdict.verdict);
      assert.equal(row.threshold, view.verdict.threshold);
      assert.equal(row.confidence, view.verdict.confidence);
      assert.equal(row.rawSharpeAnn, view.candidate.rawSharpeAnn);
      assert.equal(row.sealState, view.sealState);
      assert.equal(row.overrideActive, view.overrideActive);
    }
    const a = rows.find((r) => r.issueKey === 'SAG-1');
    near(a.threshold, 2.77, 0.01);
    near(a.confidence, 0.18, 0.01);
    assert.equal(a.tries, 200);
  });

  test('sorted worst first: VOID (no confidence) before FAIL 18% before PASS 96%', async () => {
    const { svc } = setup();
    await loadThreeDemos(svc);
    const rows = await svc.register([{ id: '102', key: 'SAG-2' }, { id: '101', key: 'SAG-1' }, { id: '103', key: 'SAG-3' }]);
    assert.deepEqual(rows.map((r) => r.verdict), ['VOID', 'FAIL', 'PASS']);
  });

  test('sortRegister orders by confidence ascending, nulls first, then severity, then key', () => {
    const rows = [
      { issueKey: 'X-10', verdict: 'PASS', confidence: 0.97 },
      { issueKey: 'X-2', verdict: 'FAIL', confidence: 0.5 },
      { issueKey: 'X-9', verdict: 'INCONCLUSIVE', confidence: 0.5 },
      { issueKey: 'X-3', verdict: null, confidence: null },
      { issueKey: 'X-1', verdict: 'VOID', confidence: null },
      { issueKey: 'X-11', verdict: 'FAIL', confidence: 0.5 },
    ];
    assert.deepEqual(sortRegister(rows).map((r) => r.issueKey), ['X-3', 'X-1', 'X-2', 'X-11', 'X-9', 'X-10']);
  });

  test('issues missing from storage are skipped, not invented', async () => {
    const { svc } = setup();
    await svc.loadDemo({ id: '101', key: 'SAG-1' }, 'viewer', STORIES.A);
    const rows = await svc.register([{ id: '101', key: 'SAG-1' }, { id: '999', key: 'SAG-9' }]);
    assert.equal(rows.length, 1);
  });

  test('zero strategies gives an empty register', async () => {
    const { svc } = setup();
    assert.deepEqual(await svc.register([]), []);
    assert.deepEqual(await svc.index(), {});
  });
});

describe('visibleIssues (viewer filter)', () => {
  test('keeps only what the search returns, batches by 100, ignores non-numeric ids', async () => {
    const ids = [...Array(150).keys()].map((i) => String(i + 1)).concat(['abc) OR project = X']);
    const calls = [];
    const out = await visibleIssues(ids, async (batch) => {
      calls.push(batch.length);
      return batch.filter((id) => Number(id) % 2 === 0).map((id) => ({ id, key: `K-${id}` }));
    });
    assert.deepEqual(calls, [100, 50]);
    assert.equal(out.length, 75);
    assert.deepEqual(out[0], { id: '2', key: 'K-2' });
  });

  test('a search failure propagates (the resolver then shows nothing)', async () => {
    await assert.rejects(visibleIssues(['1'], async () => { throw new Error('403'); }));
  });
});

describe('audit', () => {
  test('demo chains verify, including a ledger longer than the 100-entry segment', async () => {
    const { store, svc } = setup();
    await loadThreeDemos(svc);
    const a = await store.get(issueStorageKey('101'));
    const audit = auditChains(a);
    assert.equal(audit.ok, true);
    assert.equal(audit.trials.checkpointCount, 100);
    assert.equal(audit.trials.lastIndex, 200);
  });

  test('a tampered stored trial is reported broken at its index', async () => {
    const { store, svc } = setup();
    await svc.loadDemo({ id: '101', key: 'SAG-1' }, 'viewer', STORIES.A);
    const a = await store.get(issueStorageKey('101'));
    a.trials.recent[5].sharpeAnn = 9.99;
    const audit = auditChains(a);
    assert.equal(audit.ok, false);
    assert.equal(audit.trials.brokenAt, 106);
    assert.equal(registerRow({ id: '101', key: 'SAG-1' }, a).audit.ok, false);
  });

  test('a tampered override entry is reported broken', async () => {
    const { store, svc } = setup();
    await svc.loadDemo({ id: '101', key: 'SAG-1' }, 'viewer', STORIES.A);
    await svc.recordOverride('101', 'acct-bob', { reason: 'paper trade only' });
    const a = await store.get(issueStorageKey('101'));
    assert.equal(auditChains(a).overrides.ok, true);
    a.overrideLog[0].reason = 'edited later';
    assert.equal(auditChains(a).overrides.ok, false);
  });
});

describe('luck-threshold explorer', () => {
  test('spec values with SD 1.0', () => {
    near(thresholdExplorer(200, 1).threshold, 2.77, 0.01);
    near(thresholdExplorer(100, 1).threshold, 2.53, 0.01);
    near(thresholdExplorer(3, 1).threshold, 0.85, 0.01);
    assert.equal(thresholdExplorer(1, 1).threshold, 0);
  });

  test('reference table covers N = 1, 10, 100, 1000, 10000, increasing, scaled by SD', () => {
    const r = thresholdExplorer(50, 0.5);
    assert.deepEqual(r.table.map((x) => x.n), EXPLORER_NS);
    for (let i = 1; i < r.table.length; i++) assert.ok(r.table[i].threshold > r.table[i - 1].threshold);
    for (const row of r.table) near(row.threshold, luckThreshold(row.n, 1) * 0.5, 1e-12);
  });

  test('rejects N outside 1..100000 and SD outside (0, 10]', () => {
    for (const n of [0, -1, 1.5, 100001, NaN, 'abc']) assert.throws(() => thresholdExplorer(n, 1), RangeError);
    for (const sd of [0, -1, 11, NaN]) assert.throws(() => thresholdExplorer(10, sd), RangeError);
    near(thresholdExplorer(100000, 1).threshold, luckThreshold(100000, 1), 1e-12);
  });
});
