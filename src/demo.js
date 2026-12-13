// Demo seed: three stories from the spec, built deterministically (seeded PRNG, no network).
// Trial Sharpes are rescaled so the ledger's sample SD is exactly 1.0 and the best trial
// equals the candidate, which reproduces the spec's numbers.

import { ledgerInit, appendTrial, sealHash, canonicalJSON } from './engine/ledger.js';
import { emptyIssueState } from './service.js';

export const DEMO_AUTHOR = 'demo:overnight-agent';
export const DEMO_AUTHOR_NAME = 'Overnight sweep agent (demo)';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normals(n, seed) {
  const rand = mulberry32(seed);
  const out = [];
  while (out.length < n) {
    const u = Math.max(rand(), 1e-12);
    const v = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    out.push(r * Math.cos(2 * Math.PI * v));
    if (out.length < n) out.push(r * Math.sin(2 * Math.PI * v));
  }
  return out;
}

/** n values with sample SD exactly 1 and maximum exactly `best`. */
export function scaledSharpes(n, best, seed) {
  const z = normals(n, seed);
  const mean = z.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(z.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
  const zMax = Math.max(...z);
  const shift = best - zMax / sd;
  return z.map((x) => (x === zMax ? best : x / sd + shift));
}

function logAll(sharpes, now, paramsFor) {
  let trials = ledgerInit();
  sharpes.forEach((s, i) => {
    trials = appendTrial(trials, {
      params: paramsFor(i),
      dataWindow: '2021-01-04..2021-12-31',
      sharpeAnn: Math.round(s * 1e6) / 1e6,
      observations: 252,
      tradeCount: 150 + (i % 60),
      costsIncluded: true,
      loggedBy: DEMO_AUTHOR,
      loggedAt: now(),
    });
  });
  return trials;
}

function sealOf(candidate, trialCount, at) {
  const sealed = {
    name: candidate.name, hypothesis: candidate.hypothesis, params: candidate.params,
    successBar: candidate.successBar, holdoutWindow: candidate.holdoutWindow,
    maxLoss: candidate.maxLoss, killSwitchOwner: candidate.killSwitchOwner,
  };
  return {
    hash: sealHash(candidate), sealedAt: at, sealedBy: DEMO_AUTHOR,
    paramsCanonical: canonicalJSON(sealed), trialCountAtSeal: trialCount, comment: null,
  };
}

const COMMON = {
  successBar: 'Confidence it beats luck ≥ 95% and holdout Sharpe > 0',
  maxLoss: '8% drawdown',
  killSwitchOwner: 'Head of Risk (demo)',
  skew: 0,
  kurtosis: 3,
  costsIncluded: true,
  effectiveTrials: null,
  effectiveTrialsReason: '',
};

/** Story A — the agent's winner: 200 trials, best 1.85, T=252, no seal, no holdout → FAIL. */
export function storyA(now) {
  const sharpes = scaledSharpes(200, 1.85, 20261213);
  const best = sharpes.indexOf(1.85);
  const state = emptyIssueState();
  state.author = DEMO_AUTHOR;
  state.trials = logAll(sharpes, now, (i) => `mean-reversion lookback=${10 + (i % 40)} z=${(1 + (i % 5) * 0.25).toFixed(2)}`);
  state.candidate = {
    ...COMMON,
    name: `Overnight sweep winner #${best + 1}`,
    hypothesis: 'Short-horizon mean reversion in liquid large caps',
    params: `lookback=${10 + (best % 40)} z=${(1 + (best % 5) * 0.25).toFixed(2)}`,
    holdoutWindow: '2022-01-03..2022-12-30',
    rawSharpeAnn: 1.85,
    observations: 252,
    tradeCount: 184,
  };
  return state;
}

function honestBase(now) {
  const state = emptyIssueState();
  state.author = DEMO_AUTHOR;
  state.trials = logAll([1.9, 0.9, -0.1], now, (i) => ['trend lookback=60', 'trend lookback=120', 'trend lookback=20'][i]);
  state.candidate = {
    ...COMMON,
    name: 'Trend 60d (pre-registered)',
    hypothesis: '60-day time-series momentum persists across futures markets',
    params: 'trend lookback=60 vol-target=10%',
    holdoutWindow: '2024-01-02..2024-12-31',
    rawSharpeAnn: 1.9,
    observations: 756,
    tradeCount: 212,
  };
  state.seal = sealOf(state.candidate, 3, now());
  return state;
}

/** Story B — the honest one: 3 trials, sealed before holdout, raw 1.90, T=756, holdout 1.35 → PASS. */
export function storyB(now) {
  const state = honestBase(now);
  state.holdout = { sharpeAnn: 1.35, enteredBy: DEMO_AUTHOR, enteredAt: now(), sealHash: state.seal.hash };
  return state;
}

/** Story C — the goalpost move: sealed, then parameters edited → VOID (hash mismatch). */
export function storyC(now) {
  const state = honestBase(now);
  state.candidate = { ...state.candidate, params: 'trend lookback=45 vol-target=12%' };
  return state;
}

export const STORIES = { A: storyA, B: storyB, C: storyC };
