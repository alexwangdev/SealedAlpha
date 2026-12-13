import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseWindow, checkHoldout } from '../src/engine/windows.js';
import { sealHash } from '../src/engine/ledger.js';
import { evaluateVerdict } from '../src/engine/verdict.js';
import { createService, computeVerdict, gateDecision, sealedChanges } from '../src/service.js';
import { STORIES } from '../src/demo.js';

const memoryStore = () => { const m = new Map(); return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } }; };

describe('F8 window parsing', () => {
  test('reads full dates, months, years and the usual separators', () => {
    assert.deepEqual(parseWindow('2021-01-04..2023-12-29'), { start: '2021-01-04', end: '2023-12-29' });
    assert.deepEqual(parseWindow('2021-01 to 2023-02'), { start: '2021-01-01', end: '2023-02-28' });
    assert.deepEqual(parseWindow('2015-2024'), { start: '2015-01-01', end: '2024-12-31' });
    assert.deepEqual(parseWindow('2024-02/2024-02'), { start: '2024-02-01', end: '2024-02-29' });
    assert.deepEqual(parseWindow(' 2022 – 2023 '), { start: '2022-01-01', end: '2023-12-31' });
  });
  test('rejects one date, reversed order, impossible dates and free text', () => {
    for (const bad of ['2024', '2024-12-31..2024-01-01', '2023-02-30..2023-03-01', '2021-13..2022-01', 'last year', 'from 2021 to 2022', '2021..2022..2023', '', null]) {
      assert.equal(parseWindow(bad), null, String(bad));
    }
  });
});

describe('F8 holdout checks', () => {
  const ok = { inSampleWindow: '2021-01-04..2023-12-29', holdoutWindow: '2024-01-02..2024-12-31', sealedAt: '2026-12-13T00:00:00.000Z', holdoutEnteredAt: '2026-12-13T00:00:05.000Z' };
  test('separate windows, entered after the seal and after the window: no failures', () => {
    assert.deepEqual(checkHoldout(ok), { failures: [], notes: [] });
  });
  test('overlap names both windows and the shared span', () => {
    const r = checkHoldout({ ...ok, holdoutWindow: '2023-07-03..2024-06-28' });
    assert.deepEqual(r.failures, ['Holdout window 2023-07-03..2024-06-28 overlaps the in-sample window 2021-01-04..2023-12-29 (shared 2023-07-03..2023-12-29). The holdout must be data the strategy was not fitted on.']);
  });
  test('a single shared day is an overlap', () => {
    assert.equal(checkHoldout({ ...ok, holdoutWindow: '2023-12-29..2024-12-31' }).failures.length, 1);
  });
  test('holdout entered before the seal fails', () => {
    const r = checkHoldout({ ...ok, holdoutEnteredAt: '2026-12-12T09:00:00.000Z' });
    assert.deepEqual(r.failures, ['Holdout result was entered on 2026-12-12, before the criteria were sealed on 2026-12-13.']);
  });
  test('holdout entered before its window ends fails', () => {
    const r = checkHoldout({ ...ok, holdoutWindow: '2026-06-01..2027-05-31' });
    assert.deepEqual(r.failures, ['Holdout result was entered on 2026-12-13, before its window ends on 2027-05-31.']);
  });
  test('missing or unreadable windows become notes, not failures', () => {
    assert.deepEqual(checkHoldout({ ...ok, inSampleWindow: undefined }).notes, ['No in-sample window recorded, so holdout overlap was not checked.']);
    const r = checkHoldout({ ...ok, holdoutWindow: 'calendar 2024' });
    assert.equal(r.failures.length, 0);
    assert.equal(r.notes.length, 1);
  });
});

describe('F8 in the verdict and the gate', () => {
  const A = { rawSharpeAnn: 1.9, observations: 756, trialCount: 3, trialSharpeSdAnn: 1, costsIncluded: true, tradeCount: 212, holdoutSharpeAnn: 1.35, sealState: 'valid' };
  test('an overlap is a definitive FAIL and comes first, even with no holdout entered', () => {
    const f = ['Holdout window overlaps.'];
    const v = evaluateVerdict({ ...A, holdoutSharpeAnn: null, holdoutCheck: { failures: f, notes: [] } });
    assert.equal(v.verdict, 'FAIL');
    assert.equal(v.reasons[0], f[0]);
  });
  test('notes are listed but do not change a PASS', () => {
    const v = evaluateVerdict({ ...A, holdoutCheck: { failures: [], notes: ['No in-sample window recorded, so holdout overlap was not checked.'] } });
    assert.equal(v.verdict, 'PASS');
    assert.ok(v.reasons.includes('No in-sample window recorded, so holdout overlap was not checked.'));
  });
  test('demo stories keep their verdicts', () => {
    let t = 0;
    const now = () => new Date(Date.UTC(2026, 11, 13, 0, 0, t++)).toISOString();
    assert.equal(computeVerdict(STORIES.A(now)).verdict, 'FAIL');
    assert.equal(computeVerdict(STORIES.B(now)).verdict, 'PASS');
    assert.equal(computeVerdict(STORIES.C(now)).verdict, 'VOID');
  });
  test('an overlapping candidate is blocked at the gate with the overlap reason', async () => {
    let t = 0;
    const svc = createService({ store: memoryStore(), now: () => new Date(Date.UTC(2026, 11, 13, 0, 0, t++)).toISOString() });
    const issue = { id: '10001', key: 'SAG-1' };
    for (const s of [1.9, 0.9, -0.1]) await svc.logTrial(issue, 'u1', { params: `p${s}`, dataWindow: '2021-2023', sharpeAnn: s, observations: 756, tradeCount: 200, costsIncluded: true });
    await svc.saveCandidate(issue, 'u1', {
      name: 'Trend', hypothesis: 'h', params: 'lookback=60', successBar: 'b', maxLoss: '8%', killSwitchOwner: 'Risk',
      inSampleWindow: '2021-01-04..2023-12-29', holdoutWindow: '2023-10-02..2024-09-30',
      rawSharpeAnn: 1.9, observations: 756, tradeCount: 212, costsIncluded: true,
    });
    await svc.seal(issue, 'u1');
    await svc.enterHoldout(issue, 'u1', { holdoutSharpeAnn: 1.35 });
    const state = await svc.load(issue);
    const g = gateDecision(state);
    assert.equal(g.allowed, false);
    assert.match(g.message, /^Sealed Alpha verdict is FAIL: Holdout window 2023-10-02\.\.2024-09-30 overlaps the in-sample window/);
  });
  test('saving rejects windows that are not two dates in order', async () => {
    const svc = createService({ store: memoryStore(), now: () => '2026-12-13T00:00:00.000Z' });
    const c = { name: 'n', hypothesis: 'h', params: 'p', successBar: 'b', maxLoss: 'm', killSwitchOwner: 'k', rawSharpeAnn: 1, observations: 252, tradeCount: 50, costsIncluded: true, holdoutWindow: '2024-01-02..2024-12-31' };
    await assert.rejects(svc.saveCandidate({ id: '1', key: 'X-1' }, 'u', { ...c, inSampleWindow: 'last three years' }), /In-sample window must be two dates in order/);
    await assert.rejects(svc.saveCandidate({ id: '1', key: 'X-1' }, 'u', { ...c, inSampleWindow: '2021..2023', holdoutWindow: '2024-12..2024-01' }), /Holdout window must be two dates in order/);
  });
});

describe('F8 keeps old seals valid', () => {
  const old = { name: 'n', hypothesis: 'h', params: 'p', successBar: 'b', holdoutWindow: '2024', maxLoss: 'm', killSwitchOwner: 'k' };
  test('a record sealed before the in-sample window existed keeps its hash', () => {
    assert.equal(sealHash({ ...old, inSampleWindow: '' }), sealHash(old));
    assert.equal(sealHash({ ...old, inSampleWindow: undefined }), sealHash(old));
  });
  test('the in-sample window is sealed once given', () => {
    assert.notEqual(sealHash({ ...old, inSampleWindow: '2021..2023' }), sealHash(old));
  });
  test('an old seal with no in-sample window shows no change for it', () => {
    const seal = { paramsCanonical: JSON.stringify(old) };
    assert.deepEqual(sealedChanges(seal, { ...old, inSampleWindow: '' }), []);
    assert.deepEqual(sealedChanges(seal, { ...old, inSampleWindow: '2021..2023' }).map((c) => c.field), ['inSampleWindow']);
  });
});
