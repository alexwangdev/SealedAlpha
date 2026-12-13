import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../src/service.js';
import { STORIES } from '../src/demo.js';
import { verdictProperty, propertyWriter, ISSUE_PROPERTY_KEY } from '../src/property.js';

function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : undefined; },
    async set(k, v) { m.set(k, JSON.stringify(v)); },
  };
}

function setup(put) {
  let t = 0;
  const puts = [];
  const quiet = { error: () => {} };
  const writer = propertyWriter(put ?? (async (id, value) => { puts.push({ id, value }); return { ok: true, status: 200 }; }), quiet);
  const svc = createService({ store: memoryStore(), now: () => new Date(Date.UTC(2026, 11, 13, 0, 0, t++)).toISOString(), onSaved: writer });
  return { svc, puts };
}

const CANDIDATE = {
  name: 'n', hypothesis: 'h', params: 'p', successBar: 'b', inSampleWindow: '2021-01..2023-12', holdoutWindow: '2024-01..2024-12', maxLoss: 'm', killSwitchOwner: 'k',
  rawSharpeAnn: 1.9, observations: 756, tradeCount: 212, costsIncluded: true,
};
const TRIAL = { params: 'p', dataWindow: 'w', sharpeAnn: 0.5, observations: 252, tradeCount: 40, costsIncluded: true };

describe('JQL issue property', () => {
  test('property key matches the manifest', () => {
    assert.equal(ISSUE_PROPERTY_KEY, 'sealed-alpha');
  });

  test('demo A/B/C write FAIL 200 18%, PASS 3 96%, VOID 3 (no confidence)', async () => {
    const { svc, puts } = setup();
    await svc.loadDemo({ id: '1', key: 'SAG-1' }, 'v', STORIES.A);
    await svc.loadDemo({ id: '2', key: 'SAG-2' }, 'v', STORIES.B);
    await svc.loadDemo({ id: '3', key: 'SAG-3' }, 'v', STORIES.C);
    assert.deepEqual(puts.map((p) => p.id), ['1', '2', '3']);
    assert.equal(puts[0].value.verdict, 'FAIL');
    assert.equal(puts[0].value.tries, 200);
    assert.equal(puts[0].value.confidence, 18);
    assert.equal(puts[1].value.verdict, 'PASS');
    assert.equal(puts[1].value.confidence, 96);
    assert.deepEqual(puts[2].value, { verdict: 'VOID', tries: 3 });
  });

  test('written on log, bulk log, candidate, seal, holdout and override', async () => {
    const { svc, puts } = setup();
    await svc.logTrial('9', 'author', TRIAL);
    assert.deepEqual(puts.at(-1).value, { verdict: 'NONE', tries: 1 });
    await svc.logTrials('9', 'author', [TRIAL, TRIAL]);
    assert.equal(puts.at(-1).value.tries, 3);
    await svc.saveCandidate('9', 'author', CANDIDATE);
    assert.equal(puts.at(-1).value.verdict, 'INCONCLUSIVE');
    await svc.seal('9', 'author');
    const n = puts.length;
    await svc.enterHoldout('9', 'author', { holdoutSharpeAnn: 1.2 });
    assert.equal(puts.length, n + 1);
    await svc.saveCandidate('9', 'author', { ...CANDIDATE, tradeCount: 5 });
    assert.equal(puts.at(-1).value.verdict, 'FAIL');
    const before = puts.length;
    await svc.recordOverride('9', 'approver', { reason: 'r' });
    assert.equal(puts.length, before + 1);
  });

  test('a failed or throwing property write never fails the main operation', async () => {
    for (const put of [async () => ({ ok: false, status: 403 }), async () => { throw new Error('network'); }]) {
      const { svc } = setup(put);
      const view = await svc.logTrial('9', 'author', TRIAL);
      assert.equal(view.trials.count, 1);
      assert.equal((await svc.load('9')).trials.count, 1);
    }
  });

  test('a throwing onSaved hook is also contained by the service', async () => {
    const svc = createService({ store: memoryStore(), onSaved: async () => { throw new Error('boom'); } });
    const orig = console.error;
    console.error = () => {};
    try {
      const view = await svc.logTrial('9', 'author', TRIAL);
      assert.equal(view.trials.count, 1);
    } finally {
      console.error = orig;
    }
  });

  test('verdictProperty stores a whole percent like the panel and omits NaN', () => {
    const state = { trials: { count: 7 } };
    assert.deepEqual(verdictProperty(state, { verdict: 'PASS', confidence: 0.9649 }), { verdict: 'PASS', tries: 7, confidence: 96 });
    assert.deepEqual(verdictProperty(state, { verdict: 'INCONCLUSIVE', confidence: NaN }), { verdict: 'INCONCLUSIVE', tries: 7 });
    assert.deepEqual(verdictProperty(state, null), { verdict: 'NONE', tries: 7 });
  });
});
