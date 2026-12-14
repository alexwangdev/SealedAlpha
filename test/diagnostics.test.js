import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { luckThreshold, deflatedSharpe } from '../src/engine/dsr.js';
import { requiredSharpe, triesBudget, minTrackRecord, harveyLiuHaircut, passDiagnostics, TRIES_BUDGET_CAP } from '../src/engine/diagnostics.js';
import { evaluateVerdict } from '../src/engine/verdict.js';

const dsr = (srAnn, sr0Ann, T, skew = 0, kurtosis = 3) => deflatedSharpe({ srAnn, sr0Ann, observations: T, skew, kurtosis }).dsr;

describe('F6 required Sharpe', () => {
  test('lands exactly on the bar: at it passes, just below fails', () => {
    for (const [N, T] of [[200, 252], [3, 756], [100, 252], [1, 60], [10000, 1260]]) {
      const sr0 = luckThreshold(N, 1);
      const req = requiredSharpe({ sr0Ann: sr0, observations: T, bar: 0.95 });
      assert.ok(dsr(req, sr0, T) >= 0.95, `N=${N}`);
      assert.ok(dsr(req - 1e-6, sr0, T) < 0.95, `N=${N}`);
      assert.ok(req > sr0);
    }
  });
  test('story A: 200 tries at T=252 needs far more than 1.85', () => {
    const req = requiredSharpe({ sr0Ann: luckThreshold(200, 1), observations: 252, bar: 0.95 });
    assert.ok(Math.abs(req - 4.44) < 0.02, `got ${req}`);
  });
  test('a higher bar or fewer observations needs a higher Sharpe', () => {
    const sr0 = luckThreshold(50, 1);
    const a = requiredSharpe({ sr0Ann: sr0, observations: 252, bar: 0.95 });
    assert.ok(requiredSharpe({ sr0Ann: sr0, observations: 252, bar: 0.99 }) > a);
    assert.ok(requiredSharpe({ sr0Ann: sr0, observations: 120, bar: 0.95 }) > a);
  });
  test('fat tails and negative skew raise the bar', () => {
    const sr0 = luckThreshold(50, 1);
    const base = requiredSharpe({ sr0Ann: sr0, observations: 252, bar: 0.95 });
    assert.ok(requiredSharpe({ sr0Ann: sr0, observations: 252, kurtosis: 10, bar: 0.95 }) > base);
    assert.ok(requiredSharpe({ sr0Ann: sr0, observations: 252, skew: -2, bar: 0.95 }) > base);
  });
  test('a 50% bar is met at the threshold itself; one observation is not judgeable', () => {
    const sr0 = luckThreshold(20, 1);
    assert.equal(requiredSharpe({ sr0Ann: sr0, observations: 252, bar: 0.5 }), sr0);
    assert.equal(requiredSharpe({ sr0Ann: sr0, observations: 1, bar: 0.95 }), null);
  });
});

describe('F6 tries budget', () => {
  test('is the exact boundary: passes at K, fails at K+1', () => {
    for (const [sr, T] of [[1.9, 756], [2.5, 504], [3.0, 252]]) {
      const { maxTries, unlimited } = triesBudget({ srAnn: sr, sd: 1, observations: T, bar: 0.95 });
      assert.equal(unlimited, false);
      assert.ok(maxTries >= 1);
      assert.ok(dsr(sr, luckThreshold(maxTries, 1), T) >= 0.95, `sr=${sr}`);
      assert.ok(dsr(sr, luckThreshold(maxTries + 1, 1), T) < 0.95, `sr=${sr}`);
    }
  });
  test('story B (1.90, T=756) passes at 3 tries, so its budget is at least 3', () => {
    assert.ok(triesBudget({ srAnn: 1.9, sd: 1, observations: 756, bar: 0.95 }).maxTries >= 3);
  });
  test('0 when it fails even as the only try; capped when it passes at 10 million', () => {
    assert.deepEqual(triesBudget({ srAnn: 0.5, sd: 1, observations: 252, bar: 0.95 }), { maxTries: 0, unlimited: false });
    assert.deepEqual(triesBudget({ srAnn: 12, sd: 1, observations: 2520, bar: 0.95 }), { maxTries: TRIES_BUDGET_CAP, unlimited: true });
  });
  test('more dispersion across tries means a smaller budget', () => {
    const narrow = triesBudget({ srAnn: 2.5, sd: 0.5, observations: 504, bar: 0.95 }).maxTries;
    const wide = triesBudget({ srAnn: 2.5, sd: 1.5, observations: 504, bar: 0.95 }).maxTries;
    assert.ok(narrow > wide);
  });
});

describe('F6 in the verdict', () => {
  const A = { rawSharpeAnn: 1.85, observations: 252, trialCount: 200, trialSharpeSdAnn: 1, costsIncluded: true, tradeCount: 184, holdoutSharpeAnn: null, sealState: 'missing' };
  test('story A carries the needed Sharpe and budget lines', () => {
    const v = evaluateVerdict(A);
    assert.equal(v.verdict, 'FAIL');
    assert.ok(v.diagnostics.requiredSharpe > 4.4 && v.diagnostics.requiredSharpe < 4.5);
    assert.match(v.diagnostics.lines[0], /^Sharpe needed to pass after 200 tries: 4\.4\d \(you have 1\.85\)\.$/);
    assert.match(v.diagnostics.lines[1], /^This result would pass only if tries ≤ \d+ \(now 200\)\.$/);
    assert.ok(v.diagnostics.maxTries < 200);
  });
  test('reasons are unchanged, so the gate message keeps its first reason', () => {
    assert.match(evaluateVerdict(A).reasons[0], /^Not distinguishable from luck/);
  });
  test('uses the policy bar and effective trials', () => {
    const strict = evaluateVerdict({ ...A, policy: { confidenceBar: 0.99 } });
    assert.ok(strict.diagnostics.requiredSharpe > evaluateVerdict(A).diagnostics.requiredSharpe);
    const eff = evaluateVerdict({ ...A, effectiveTrials: 20, effectiveTrialsReason: 'correlated lookbacks' });
    assert.match(eff.diagnostics.lines[0], /after 20 tries/);
  });
  test('VOID has no diagnostics', () => {
    assert.equal(evaluateVerdict({ ...A, sealState: 'mismatch' }).diagnostics, null);
  });
  test('passDiagnostics agrees with the verdict threshold', () => {
    const sr0 = luckThreshold(200, 1);
    const d = passDiagnostics({ srAnn: 1.85, n: 200, sd: 1, sr0Ann: sr0, observations: 252, bar: 0.95 });
    assert.deepEqual(d, evaluateVerdict(A).diagnostics);
  });
});

describe('F7 minimum track record length', () => {
  test('is the exact boundary: passes at T*, fails one day shorter', () => {
    for (const [sr, N, k] of [[1.9, 3, 3], [2.5, 20, 3], [3.0, 100, 6], [1.2, 1, 3]]) {
      const sr0 = luckThreshold(N, 1);
      const t = minTrackRecord({ srAnn: sr, sr0Ann: sr0, kurtosis: k, bar: 0.95 });
      assert.ok(t >= 2);
      assert.ok(dsr(sr, sr0, t, 0, k) >= 0.95, `sr=${sr}`);
      if (t > 2) assert.ok(dsr(sr, sr0, t - 1, 0, k) < 0.95, `sr=${sr}`);
    }
  });
  test('null when the Sharpe does not beat the luck threshold', () => {
    assert.equal(minTrackRecord({ srAnn: 1.85, sr0Ann: luckThreshold(200, 1), bar: 0.95 }), null);
    assert.equal(minTrackRecord({ srAnn: 1, sr0Ann: 1, bar: 0.95 }), null);
  });
  test('closer to the threshold needs a longer record', () => {
    const sr0 = luckThreshold(10, 1);
    assert.ok(minTrackRecord({ srAnn: sr0 + 0.5, sr0Ann: sr0, bar: 0.95 }) > minTrackRecord({ srAnn: sr0 + 1.5, sr0Ann: sr0, bar: 0.95 }));
  });
  test('story lines: A can never get there, B already has enough', () => {
    const A = evaluateVerdict({ rawSharpeAnn: 1.85, observations: 252, trialCount: 200, trialSharpeSdAnn: 1, costsIncluded: true, tradeCount: 184, holdoutSharpeAnn: null, sealState: 'missing' });
    assert.equal(A.diagnostics.minTrackRecordDays, null);
    assert.equal(A.diagnostics.lines[2], 'At Sharpe 1.85 no track record is long enough: it does not beat the luck threshold 2.77.');
    const B = evaluateVerdict({ rawSharpeAnn: 1.9, observations: 756, trialCount: 3, trialSharpeSdAnn: 1, costsIncluded: true, tradeCount: 212, holdoutSharpeAnn: 1.35, sealState: 'valid' });
    assert.equal(B.verdict, 'PASS');
    assert.equal(B.diagnostics.moreDaysNeeded, 0);
    assert.ok(B.diagnostics.minTrackRecordDays <= 756);
    assert.match(B.diagnostics.lines[2], /^Track record long enough: about [\d,]+ days are needed at this Sharpe; it has 756\.$/);
  });
  test('a short record that beats the threshold says how many more days', () => {
    const v = evaluateVerdict({ rawSharpeAnn: 1.9, observations: 120, trialCount: 3, trialSharpeSdAnn: 1, costsIncluded: true, tradeCount: 80, holdoutSharpeAnn: null, sealState: 'valid' });
    const d = v.diagnostics;
    assert.equal(d.moreDaysNeeded, d.minTrackRecordDays - 120);
    assert.ok(d.moreDaysNeeded > 0);
    assert.match(d.lines[2], /^Needs about [\d,]+ days of track record at this Sharpe: about [\d,]+ more days \(it has 120\)\.$/);
  });
});

describe('Harvey–Liu haircut (second method)', () => {
  test('one try: no haircut', () => {
    const h = harveyLiuHaircut({ srAnn: 1.5, observations: 756, n: 1 });
    assert.equal(h.adjustedSharpe, 1.5);
    assert.equal(h.haircut, 0);
  });
  test('round trip: the adjusted Sharpe has exactly n times the p-value', () => {
    const h = harveyLiuHaircut({ srAnn: 2.5, observations: 504, n: 20 });
    const back = harveyLiuHaircut({ srAnn: h.adjustedSharpe, observations: 504, n: 1 });
    assert.ok(Math.abs(back.pValue / (20 * h.pValue) - 1) < 1e-6);
  });
  test('story A loses everything; story B keeps about 1.71 (a 10% haircut)', () => {
    const A = harveyLiuHaircut({ srAnn: 1.85, observations: 252, n: 200 });
    assert.equal(A.adjustedSharpe, 0);
    assert.equal(A.haircut, 1);
    const B = harveyLiuHaircut({ srAnn: 1.9, observations: 756, n: 3 });
    assert.ok(Math.abs(B.adjustedSharpe - 1.714) < 0.005, `got ${B.adjustedSharpe}`);
    assert.ok(Math.abs(B.haircut - 0.098) < 0.005);
  });
  test('more tries, bigger haircut; zero or negative Sharpe is cut entirely', () => {
    const few = harveyLiuHaircut({ srAnn: 2.5, observations: 504, n: 10 }).haircut;
    const many = harveyLiuHaircut({ srAnn: 2.5, observations: 504, n: 1000 }).haircut;
    assert.ok(many > few);
    assert.equal(harveyLiuHaircut({ srAnn: 0, observations: 504, n: 5 }).haircut, 1);
    assert.equal(harveyLiuHaircut({ srAnn: -0.4, observations: 504, n: 5 }).adjustedSharpe, 0);
  });
  test('appears as the fourth "what it would take" line', () => {
    const A = evaluateVerdict({ rawSharpeAnn: 1.85, observations: 252, trialCount: 200, trialSharpeSdAnn: 1, costsIncluded: true, tradeCount: 184, holdoutSharpeAnn: null, sealState: 'missing' });
    assert.equal(A.diagnostics.lines[3], 'Second method (Harvey–Liu): after 200 tries, nothing of the 1.85 Sharpe survives the multiple-testing adjustment.');
    const B = evaluateVerdict({ rawSharpeAnn: 1.9, observations: 756, trialCount: 3, trialSharpeSdAnn: 1, costsIncluded: true, tradeCount: 212, holdoutSharpeAnn: 1.35, sealState: 'valid' });
    assert.equal(B.diagnostics.lines[3], 'Second method (Harvey–Liu): after 3 tries, 1.90 is worth about 1.71 (a 10% haircut).');
  });
});
