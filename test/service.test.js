import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  createService, gateDecision, computeVerdict, sealStateOf, ValidationError, INDEX_KEY, issueStorageKey,
} from '../src/service.js';
import { STORIES, DEMO_AUTHOR, scaledSharpes } from '../src/demo.js';
import { trialSharpeSd, verifyChain } from '../src/engine/ledger.js';

const near = (a, e, tol) => assert.ok(Math.abs(a - e) <= tol, `expected ~${e}, got ${a}`);

function memoryStore() {
  const m = new Map();
  return {
    // Round-trip through JSON like KVS does, so nothing relies on shared references.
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

const ALICE = 'acct-alice';
const BOB = 'acct-bob';

const candidateInput = {
  name: 'Trend 60d', hypothesis: 'Momentum persists', params: 'lookback=60', successBar: 'DSR ≥ 95%',
  inSampleWindow: '2021-01-04..2023-12-29', holdoutWindow: '2024-01-02..2024-12-31', maxLoss: '8%', killSwitchOwner: 'Risk', rawSharpeAnn: '1.9', observations: '756',
  skew: '0', kurtosis: '3', tradeCount: '212', costsIncluded: true,
};
const trialInput = (s) => ({ params: 'p', dataWindow: '2021', sharpeAnn: s, observations: 252, tradeCount: 100, costsIncluded: true });

describe('demo stories', () => {
  test('scaled demo Sharpes have SD 1 and the requested best', () => {
    const xs = scaledSharpes(200, 1.85, 1);
    assert.equal(Math.max(...xs), 1.85);
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    near(Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / 199), 1, 1e-9);
  });

  test('Story A: 200 trials, threshold 2.77, confidence 18%, FAIL, gate blocks', () => {
    const s = STORIES.A(() => '2026-12-13T00:00:00Z');
    assert.equal(s.trials.count, 200);
    near(trialSharpeSd(s.trials), 1, 1e-5);
    const v = computeVerdict(s);
    assert.equal(v.verdict, 'FAIL');
    near(v.threshold, 2.77, 0.005);
    near(v.confidence, 0.18, 0.005);
    assert.equal(gateDecision(s).allowed, false);
    assert.match(gateDecision(s).message, /FAIL/);
  });

  test('Story B: sealed before holdout, PASS, gate allows', () => {
    const s = STORIES.B(() => '2026-12-13T00:00:00Z');
    assert.equal(sealStateOf(s), 'valid');
    const v = computeVerdict(s);
    assert.equal(v.verdict, 'PASS');
    near(v.confidence, 0.96, 0.005);
    assert.equal(gateDecision(s).allowed, true);
  });

  test('Story C: parameters edited after seal → VOID, gate blocks', () => {
    const s = STORIES.C(() => '2026-12-13T00:00:00Z');
    assert.equal(sealStateOf(s), 'mismatch');
    assert.equal(computeVerdict(s).verdict, 'VOID');
    assert.equal(gateDecision(s).allowed, false);
  });

  test('demo ledgers verify end to end from their checkpoint', () => {
    for (const k of ['A', 'B', 'C']) {
      const s = STORIES[k](() => '2026-12-13T00:00:00Z');
      const r = verifyChain(s.trials.recent, s.trials.chainHead, { baseHash: s.trials.baseHash, baseCount: s.trials.baseCount });
      assert.equal(r.ok, true, `story ${k}`);
    }
  });

  test('loadDemo stores the story and updates the index', async () => {
    const { store, svc } = setup();
    const { view } = await svc.loadDemo('10001', ALICE, STORIES.A);
    assert.equal(view.verdict.verdict, 'FAIL');
    assert.equal(view.trials.count, 200);
    const index = await store.get(INDEX_KEY);
    assert.equal(index['10001'].verdict, 'FAIL');
    // KVS cap is 128 KB per value: keep well under it.
    assert.ok(store.raw.get(issueStorageKey('10001')).length < 64 * 1024);
  });
});

describe('service flow', () => {
  test('empty issue shows the empty state', async () => {
    const { svc } = setup();
    const v = await svc.getView('1', ALICE);
    assert.equal(v.empty, true);
    assert.equal(v.verdict, null);
  });

  test('first writer becomes the author', async () => {
    const { svc } = setup();
    await svc.logTrial('1', ALICE, trialInput(0.5));
    await svc.logTrial('1', BOB, trialInput(0.7));
    const v = await svc.getView('1', ALICE);
    assert.equal(v.author, ALICE);
    assert.equal(v.trials.count, 2);
  });

  test('invalid trial input is rejected with a readable message', async () => {
    const { svc } = setup();
    await assert.rejects(svc.logTrial('1', ALICE, { ...trialInput('abc') }), ValidationError);
    await assert.rejects(svc.logTrial('1', ALICE, { ...trialInput(1), params: '' }), /Parameters summary is required/);
  });

  test('holdout requires a valid seal', async () => {
    const { svc } = setup();
    await svc.saveCandidate('1', ALICE, candidateInput);
    await assert.rejects(svc.enterHoldout('1', ALICE, { holdoutSharpeAnn: 1 }), /NOT SEALED/);
  });

  test('seal → holdout → PASS; a second holdout on the same seal is refused', async () => {
    const { svc } = setup();
    for (const s of [1.9, 0.9, -0.1]) await svc.logTrial('1', ALICE, trialInput(s));
    await svc.saveCandidate('1', ALICE, candidateInput);
    const { seal } = await svc.seal('1', ALICE);
    assert.match(seal.hash, /^[0-9a-f]{64}$/);
    assert.equal(seal.trialCountAtSeal, 3);
    const v = await svc.enterHoldout('1', ALICE, { holdoutSharpeAnn: '1.35' });
    assert.equal(v.verdict.verdict, 'PASS');
    await assert.rejects(svc.enterHoldout('1', ALICE, { holdoutSharpeAnn: 2 }), /already recorded/);
  });

  test('logging a trial after sealing makes the verdict VOID', async () => {
    const { svc } = setup();
    await svc.logTrial('1', ALICE, trialInput(1));
    await svc.saveCandidate('1', ALICE, candidateInput);
    await svc.seal('1', ALICE);
    const v = await svc.logTrial('1', ALICE, trialInput(2));
    assert.equal(v.sealState, 'trials-after-seal');
    assert.equal(v.verdict.verdict, 'VOID');
  });

  test('resealing clears the holdout and keeps the old seal in history', async () => {
    const { svc } = setup();
    await svc.saveCandidate('1', ALICE, candidateInput);
    await svc.seal('1', ALICE);
    await svc.enterHoldout('1', ALICE, { holdoutSharpeAnn: 1 });
    await svc.seal('1', ALICE);
    const state = await svc.load('1');
    assert.equal(state.holdout, null);
    assert.equal(state.sealHistory.length, 1);
  });

  test('recordSealComment ignores a stale seal hash', async () => {
    const { svc } = setup();
    await svc.saveCandidate('1', ALICE, candidateInput);
    const { seal } = await svc.seal('1', ALICE);
    assert.equal(await svc.recordSealComment('1', 'f'.repeat(64), { id: 'x' }), null);
    await svc.recordSealComment('1', seal.hash, { id: '10042', ok: true });
    assert.deepEqual((await svc.load('1')).seal.comment, { id: '10042', ok: true });
  });
});

describe('overrides', () => {
  test('the author cannot override their own strategy', async () => {
    const { svc } = setup();
    await svc.loadDemo('1', ALICE, STORIES.A);
    await assert.rejects(svc.recordOverride('1', DEMO_AUTHOR, { reason: 'trust me' }), /independent/);
  });

  test('a reason is required', async () => {
    const { svc } = setup();
    await svc.loadDemo('1', ALICE, STORIES.A);
    await assert.rejects(svc.recordOverride('1', BOB, { reason: '  ' }), /reason is required/i);
  });

  test('independent override on Story A opens the gate and is logged with a chained hash', async () => {
    const { svc } = setup();
    await svc.loadDemo('1', ALICE, STORIES.A);
    const v1 = await svc.getView('1', BOB);
    assert.equal(v1.canOverride, true);
    const v = await svc.recordOverride('1', BOB, { reason: 'Paper-trade only, capped at 1% of book' });
    assert.equal(v.overrideActive, true);
    assert.equal(v.verdict.verdict, 'FAIL'); // the verdict itself never changes
    assert.match(v.override.hash, /^[0-9a-f]{64}$/);
    const state = await svc.load('1');
    assert.equal(gateDecision(state).allowed, true);
    assert.equal(gateDecision(state).overridden, true);
  });

  test('an override goes stale when a new trial is logged', async () => {
    const { svc } = setup();
    await svc.loadDemo('1', ALICE, STORIES.A);
    await svc.recordOverride('1', BOB, { reason: 'Paper-trade only' });
    const v = await svc.logTrial('1', BOB, trialInput(0.2));
    assert.equal(v.overrideActive, false);
    assert.equal(v.overrideLog.length, 1); // still shown, forever
    assert.equal(gateDecision(await svc.load('1')).allowed, false);
  });

  test('PASS needs no override', async () => {
    const { svc } = setup();
    await svc.loadDemo('1', ALICE, STORIES.B);
    await assert.rejects(svc.recordOverride('1', BOB, { reason: 'x' }), /no override is needed/);
  });
});

describe('gate', () => {
  test('fails closed when state cannot be read', () => {
    assert.equal(gateDecision(null).allowed, false);
    assert.equal(gateDecision(undefined).allowed, false);
  });
});
