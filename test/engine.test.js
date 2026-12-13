import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { normCdf, normInv, welfordInit, welfordAdd, welfordSampleSd } from '../src/engine/stats.js';
import { luckThreshold, deflatedSharpe } from '../src/engine/dsr.js';
import { evaluateVerdict } from '../src/engine/verdict.js';
import {
  canonicalJSON, ledgerInit, appendTrial, trialSharpeSd, verifyChain, sealHash, validateOverride, chainHash, GENESIS,
} from '../src/engine/ledger.js';

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ~${expected}, got ${actual}`);

describe('normal distribution', () => {
  test('Φ matches known values', () => {
    near(normCdf(0), 0.5, 1e-12);
    near(normCdf(1.96), 0.9750021, 1e-7);
    near(normCdf(-1.96), 0.0249979, 1e-7);
    near(normCdf(3), 0.9986501, 1e-7);
  });
  test('Φ⁻¹ matches known values and inverts Φ', () => {
    near(normInv(0.975), 1.959964, 1e-6);
    near(normInv(0.5), 0, 1e-12);
    for (const p of [1e-6, 0.01, 0.2, 0.7, 0.99, 1 - 1e-6]) {
      near(normCdf(normInv(p)), p, 1e-9, `round trip p=${p}`);
    }
  });
  test('Φ⁻¹ rejects out-of-range input', () => {
    assert.throws(() => normInv(0));
    assert.throws(() => normInv(1));
  });
});

describe('Welford running variance', () => {
  test('matches the two-pass sample SD', () => {
    const xs = [1.2, -0.4, 2.8, 0.9, 1.5, -1.1, 0.3];
    let s = welfordInit();
    for (const x of xs) s = welfordAdd(s, x);
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (xs.length - 1));
    near(welfordSampleSd(s), sd, 1e-12);
  });
  test('SD is null below two observations', () => {
    assert.equal(welfordSampleSd(welfordInit()), null);
    assert.equal(welfordSampleSd(welfordAdd(welfordInit(), 1)), null);
  });
});

describe('luck threshold (spec vectors, sd 1.0)', () => {
  test('N=1 collapses to zero', () => {
    assert.equal(luckThreshold(1, 1.0), 0);
  });
  test('N=200 → 2.77', () => near(luckThreshold(200, 1.0), 2.77, 0.005));
  test('N=3 → 0.85', () => near(luckThreshold(3, 1.0), 0.85, 0.005));
  test('N=100 → 2.53', () => near(luckThreshold(100, 1.0), 2.53, 0.005));
  test('scales linearly with dispersion', () => {
    near(luckThreshold(100, 2.0), 2 * luckThreshold(100, 1.0), 1e-12);
  });
  test('rejects a non-integer or zero trial count', () => {
    assert.throws(() => luckThreshold(0, 1));
    assert.throws(() => luckThreshold(2.5, 1));
  });
});

describe('deflated Sharpe ratio (spec vectors)', () => {
  const dsrAt = (raw, N, T, sd = 1.0) =>
    deflatedSharpe({ srAnn: raw, sr0Ann: luckThreshold(N, sd), observations: T, skew: 0, kurtosis: 3 }).dsr;

  test('N=200, raw 1.85, T=252 → 0.18', () => near(dsrAt(1.85, 200, 252), 0.18, 0.005));
  test('N=3, raw 1.90, T=756 → 0.96', () => near(dsrAt(1.9, 3, 756), 0.96, 0.005));
  test('N=100, raw 2.45, T=252 → 0.47', () => near(dsrAt(2.45, 100, 252), 0.47, 0.005));
  test('N=1 reduces to PSR (zero bar)', () => {
    const r = deflatedSharpe({ srAnn: 1, sr0Ann: 0, observations: 252, skew: 0, kurtosis: 3 });
    const sr = 1 / Math.sqrt(252);
    near(r.dsr, normCdf(sr * Math.sqrt(251) / Math.sqrt(1 + 0.5 * sr * sr)), 1e-12);
  });
  test('more trials at the same raw Sharpe lowers confidence', () => {
    assert.ok(dsrAt(2.0, 10, 252) > dsrAt(2.0, 100, 252));
    assert.ok(dsrAt(2.0, 100, 252) > dsrAt(2.0, 10000, 252));
  });
  test('non-positive variance term is reported as undefined', () => {
    // skew 20 at SR 1.0 (daily 0.063): 1 - 20·0.063 < 0 and the kurtosis term is too small to rescue it.
    const r = deflatedSharpe({ srAnn: 1, sr0Ann: 0, observations: 252, skew: 20, kurtosis: 3 });
    assert.equal(r.denominatorValid, false);
    assert.ok(Number.isNaN(r.dsr));
  });
});

const base = {
  rawSharpeAnn: 1.9, observations: 756, skew: 0, kurtosis: 3, trialCount: 3,
  trialSharpeSdAnn: 1.0, costsIncluded: true, tradeCount: 120, holdoutSharpeAnn: 1.35, sealState: 'valid',
};

describe('verdict engine', () => {
  test('Story B (honest, 3 trials, holdout 1.35) → PASS', () => {
    const v = evaluateVerdict(base);
    assert.equal(v.verdict, 'PASS');
    near(v.confidence, 0.96, 0.005);
    assert.equal(v.dispersionLabel, 'from ledger');
  });

  test('Story A (200 trials, best 1.85) → FAIL with bar and confidence reasons', () => {
    const v = evaluateVerdict({
      ...base, rawSharpeAnn: 1.85, observations: 252, trialCount: 200, holdoutSharpeAnn: 0.8,
    });
    assert.equal(v.verdict, 'FAIL');
    near(v.confidence, 0.18, 0.005);
    near(v.threshold, 2.77, 0.005);
    assert.ok(v.reasons.some((r) => r.includes('confidence 18% is below the 95% bar')));
    // The confidence figure appears once in the reasons, not repeated.
    assert.equal(v.reasons.filter((r) => r.includes('18%')).length, 1);
  });

  test('INCONCLUSIVE still reports confidence so far, exactly once', () => {
    const v = evaluateVerdict({ ...base, holdoutSharpeAnn: null });
    assert.equal(v.verdict, 'INCONCLUSIVE');
    assert.equal(v.reasons.filter((r) => r.startsWith('Confidence so far')).length, 1);
  });

  test('PASS reasons state the bar is cleared, exactly once', () => {
    const v = evaluateVerdict(base);
    assert.equal(v.reasons.filter((r) => r.includes('clears the 95% bar')).length, 1);
    assert.equal(v.reasons.filter((r) => r.includes('96%')).length, 1);
  });

  test('no trials logged falls back to assumed dispersion 1.0', () => {
    const v = evaluateVerdict({ ...base, trialCount: 1, trialSharpeSdAnn: null });
    assert.equal(v.dispersionLabel, 'assumed dispersion');
    assert.equal(v.dispersion, 1.0);
    assert.equal(v.threshold, 0);
  });

  test('Story C: parameters changed after sealing → VOID', () => {
    const v = evaluateVerdict({ ...base, sealState: 'mismatch' });
    assert.equal(v.verdict, 'VOID');
    assert.equal(v.confidence, null);
  });

  test('trials logged after sealing → VOID', () => {
    assert.equal(evaluateVerdict({ ...base, sealState: 'trials-after-seal' }).verdict, 'VOID');
  });

  test('VOID takes precedence over FAIL and INCONCLUSIVE', () => {
    const v = evaluateVerdict({ ...base, sealState: 'mismatch', costsIncluded: false, holdoutSharpeAnn: null });
    assert.equal(v.verdict, 'VOID');
  });

  test('fewer than 60 observations → INCONCLUSIVE', () => {
    assert.equal(evaluateVerdict({ ...base, observations: 59 }).verdict, 'INCONCLUSIVE');
    // At 60 observations the inconclusive gate is cleared; the hard gates then decide (DSR is low here).
    assert.notEqual(evaluateVerdict({ ...base, observations: 60, trialCount: 3 }).verdict, 'INCONCLUSIVE');
  });

  test('holdout not entered → INCONCLUSIVE', () => {
    const v = evaluateVerdict({ ...base, holdoutSharpeAnn: null });
    assert.equal(v.verdict, 'INCONCLUSIVE');
    assert.ok(v.reasons.some((r) => r.includes('Holdout result has not been entered')));
  });

  test('unsealed candidate → INCONCLUSIVE', () => {
    assert.equal(evaluateVerdict({ ...base, sealState: 'missing' }).verdict, 'INCONCLUSIVE');
  });

  test('costs not included → FAIL', () => {
    assert.equal(evaluateVerdict({ ...base, costsIncluded: false }).verdict, 'FAIL');
  });

  test('fewer than 30 trades → FAIL', () => {
    assert.equal(evaluateVerdict({ ...base, tradeCount: 29 }).verdict, 'FAIL');
    assert.equal(evaluateVerdict({ ...base, tradeCount: 30 }).verdict, 'PASS');
  });

  test('holdout Sharpe at or below zero → FAIL', () => {
    assert.equal(evaluateVerdict({ ...base, holdoutSharpeAnn: 0 }).verdict, 'FAIL');
    assert.equal(evaluateVerdict({ ...base, holdoutSharpeAnn: -0.2 }).verdict, 'FAIL');
  });

  test('DSR below 0.95 → FAIL even with a positive holdout', () => {
    const v = evaluateVerdict({ ...base, trialCount: 100, rawSharpeAnn: 2.45, observations: 252 });
    assert.equal(v.verdict, 'FAIL');
    near(v.confidence, 0.47, 0.005);
  });

  test('every failing gate is listed, not just the first', () => {
    const v = evaluateVerdict({ ...base, costsIncluded: false, tradeCount: 5, holdoutSharpeAnn: -1 });
    assert.equal(v.verdict, 'FAIL');
    assert.ok(v.reasons.length >= 3);
  });

  test('effective-trial override is ignored (N used) unless 1 <= value <= N with a reason', () => {
    const plain = evaluateVerdict(base);
    for (const bad of [
      { effectiveTrials: 2 },                                              // no reason
      { effectiveTrials: 2, effectiveTrialsReason: '   ' },                // blank reason
      { effectiveTrials: 5, effectiveTrialsReason: 'correlated' },         // above N
      { effectiveTrials: 0, effectiveTrialsReason: 'correlated' },         // below 1
    ]) {
      const v = evaluateVerdict({ ...base, ...bad });
      assert.equal(v.effectiveTrials, 3);
      assert.equal(v.threshold, plain.threshold);
    }
    const v = evaluateVerdict({ ...base, effectiveTrials: 2, effectiveTrialsReason: 'variants share one signal' });
    assert.equal(v.trialCount, 3);
    assert.equal(v.effectiveTrials, 2);
    assert.ok(v.threshold < luckThreshold(3, 1.0));
  });

  test('N=200 at raw 1.85, 252 observations, no holdout entered → FAIL (definitive DSR shortfall)', () => {
    const v = evaluateVerdict({ ...base, trialCount: 200, rawSharpeAnn: 1.85, observations: 252, holdoutSharpeAnn: null });
    assert.equal(v.verdict, 'FAIL');
    near(v.confidence, 0.18, 0.005);
  });

  test('DSR shortfall with fewer than 60 observations is not definitive → INCONCLUSIVE', () => {
    const v = evaluateVerdict({ ...base, trialCount: 200, rawSharpeAnn: 1.85, observations: 59, holdoutSharpeAnn: 0.8 });
    assert.equal(v.verdict, 'INCONCLUSIVE');
  });

  test('definitive failures beat a missing holdout', () => {
    const v = evaluateVerdict({ ...base, costsIncluded: false, holdoutSharpeAnn: null });
    assert.equal(v.verdict, 'FAIL');
  });

  test('unsealed candidate: definitive failure still FAILs', () => {
    assert.equal(evaluateVerdict({ ...base, sealState: 'missing', tradeCount: 5 }).verdict, 'FAIL');
  });

  test('unsealed candidate with everything else clean → INCONCLUSIVE with NOT SEALED message, never PASS', () => {
    const v = evaluateVerdict({ ...base, sealState: 'missing' });
    assert.equal(v.verdict, 'INCONCLUSIVE');
    assert.ok(v.reasons.some((r) => r.startsWith('NOT SEALED')));
  });

  test('plain-language wording: never describes 1 − DSR as overfitting probability', () => {
    const v = evaluateVerdict({ ...base, trialCount: 200, rawSharpeAnn: 1.85, observations: 252, holdoutSharpeAnn: 0.8 });
    for (const r of v.reasons) assert.ok(!/overfit/i.test(r));
  });
});

describe('ledger', () => {
  const trial = (s, i) => ({
    params: { lookback: i }, dataWindow: '2020-01..2023-12', sharpeAnn: s,
    observations: 252, tradeCount: 40, costsIncluded: true, loggedAt: `2026-12-13T00:00:${String(i).padStart(2, '0')}Z`,
  });

  test('appendTrial tracks count, mean, SD, best and chain head', () => {
    let st = ledgerInit();
    const sharpes = [0.5, 1.2, -0.3, 1.85];
    sharpes.forEach((s, i) => { st = appendTrial(st, trial(s, i + 1)); });
    assert.equal(st.count, 4);
    assert.equal(st.best, 1.85);
    const mean = sharpes.reduce((a, b) => a + b, 0) / 4;
    const sd = Math.sqrt(sharpes.reduce((a, x) => a + (x - mean) ** 2, 0) / 3);
    near(trialSharpeSd(st), sd, 1e-12);
    assert.notEqual(st.chainHead, GENESIS);
    assert.equal(st.recent.length, 4);
  });

  test('recent list is capped at 100 and aggregates still count every trial', () => {
    let st = ledgerInit();
    for (let i = 1; i <= 150; i++) st = appendTrial(st, trial(i / 100, i));
    assert.equal(st.recent.length, 100);
    assert.equal(st.count, 150);
  });

  test('verifyChain accepts an untouched chain', () => {
    let st = ledgerInit();
    const all = [];
    for (let i = 1; i <= 5; i++) {
      st = appendTrial(st, trial(i * 0.1, i));
      all.push(st.recent[st.recent.length - 1]);
    }
    const entries = all.map(({ hash, ...body }) => ({ ...body, hash }));
    assert.deepEqual(verifyChain(entries, st.chainHead), { ok: true, count: 5, lastIndex: 5 });
  });

  test('verifyChain detects an edited trial', () => {
    let st = ledgerInit();
    const all = [];
    for (let i = 1; i <= 3; i++) {
      st = appendTrial(st, trial(i * 0.1, i));
      all.push(st.recent[st.recent.length - 1]);
    }
    const entries = all.map(({ hash, ...body }) => ({ ...body, hash }));
    entries[1] = { ...entries[1], sharpeAnn: 9.9 };
    assert.equal(verifyChain(entries, st.chainHead).ok, false);
  });

  test('checkpoint: verifies a truncated stored segment after >100 trials', () => {
    let st = ledgerInit();
    for (let i = 1; i <= 150; i++) st = appendTrial(st, trial(i / 100, i));
    assert.equal(st.recent.length, 100);
    assert.equal(st.baseCount, 50);
    assert.equal(st.recent[0].index, 51);
    // Independently recompute the chain over entries 1..50 and check it lands on the stored checkpoint.
    let prev = GENESIS;
    for (let i = 1; i <= 50; i++) prev = chainHash(prev, { index: i, ...trial(i / 100, i) });
    assert.equal(st.baseHash, prev);
    const segment = st.recent.map(({ hash, ...body }) => ({ ...body, hash }));
    assert.deepEqual(verifyChain(segment, st.chainHead, { baseHash: st.baseHash, baseCount: st.baseCount }),
      { ok: true, count: 100, lastIndex: 150 });
  });

  test('checkpoint: tampering inside the stored segment is detected', () => {
    let st = ledgerInit();
    for (let i = 1; i <= 120; i++) st = appendTrial(st, trial(i / 100, i));
    const segment = st.recent.map(({ hash, ...body }) => ({ ...body, hash }));
    segment[5] = { ...segment[5], sharpeAnn: 9.9 };
    assert.equal(verifyChain(segment, st.chainHead, { baseHash: st.baseHash, baseCount: st.baseCount }).ok, false);
  });

  test('checkpoint: a wrong checkpoint hash is detected', () => {
    let st = ledgerInit();
    for (let i = 1; i <= 120; i++) st = appendTrial(st, trial(i / 100, i));
    const segment = st.recent.map(({ hash, ...body }) => ({ ...body, hash }));
    const bad = verifyChain(segment, st.chainHead, { baseHash: GENESIS, baseCount: st.baseCount });
    assert.equal(bad.ok, false);
  });

  test('verifyChain detects a deleted trial', () => {
    let st = ledgerInit();
    const all = [];
    for (let i = 1; i <= 3; i++) {
      st = appendTrial(st, trial(i * 0.1, i));
      all.push(st.recent[st.recent.length - 1]);
    }
    const entries = all.map(({ hash, ...body }) => ({ ...body, hash })).filter((_, i) => i !== 1);
    assert.equal(verifyChain(entries, st.chainHead).ok, false);
  });

  test('canonicalJSON is key-order independent', () => {
    assert.equal(canonicalJSON({ b: 1, a: { d: 2, c: [1, { z: 1, y: 2 }] } }),
      canonicalJSON({ a: { c: [1, { y: 2, z: 1 }], d: 2 }, b: 1 }));
  });

  test('appendTrial rejects a non-finite Sharpe', () => {
    assert.throws(() => appendTrial(ledgerInit(), trial(NaN, 1)), TypeError);
  });

  test('seal hash changes when any sealed parameter changes', () => {
    const cand = {
      name: 'Momentum v3', hypothesis: 'Trend persists over 20 days', params: { lookback: 20, threshold: 0.5 },
      successBar: 'DSR >= 0.95', holdoutWindow: '2024-01..2024-12', maxLoss: '8%', killSwitchOwner: 'risk@desk',
    };
    const h = sealHash(cand);
    assert.equal(sealHash({ ...cand }), h);
    assert.notEqual(sealHash({ ...cand, params: { lookback: 21, threshold: 0.5 } }), h);
    assert.notEqual(sealHash({ ...cand, maxLoss: '10%' }), h);
  });

  test('override must come from an independent approver with a reason', () => {
    assert.equal(validateOverride({ author: 'ana', approver: 'ana', reason: 'x' }).ok, false);
    assert.equal(validateOverride({ author: 'ana', approver: 'ben', reason: '  ' }).ok, false);
    assert.equal(validateOverride({ author: 'ana', approver: undefined, reason: 'x' }).ok, false);
    assert.equal(validateOverride({ author: 'ana', approver: 'ben', reason: 'Reviewed holdout' }).ok, true);
  });
});
