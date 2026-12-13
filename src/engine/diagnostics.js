// What it would take to pass: the DSR test run backwards. Pure and deterministic.
//   F6 requiredSharpe: the lowest annualized Sharpe that reaches the confidence bar at N tries.
//   F6 triesBudget:    the most tries after which this Sharpe would still reach the bar.
// Both search the same deflatedSharpe() the verdict uses, so they agree with it by construction.

import { luckThreshold, deflatedSharpe } from './dsr.js';

export const TRIES_BUDGET_CAP = 10000000;
const SHARPE_SEARCH_SPAN = 64; // annualized Sharpe above the threshold before giving up
const BISECT_STEPS = 60;

function passes(srAnn, sr0Ann, o) {
  const r = deflatedSharpe({ srAnn, sr0Ann, observations: o.observations, skew: o.skew, kurtosis: o.kurtosis });
  return r.denominatorValid && r.dsr >= o.bar;
}

function opts({ observations, skew = 0, kurtosis = 3, bar }) {
  return { observations, skew, kurtosis, bar };
}

/**
 * Lowest annualized Sharpe whose confidence reaches `bar` against the luck threshold `sr0Ann`,
 * with the candidate's observations, skew and kurtosis. null when nothing up to sr0Ann + 64 passes
 * (or the sample is too short to judge).
 */
export function requiredSharpe({ sr0Ann, ...rest }) {
  const o = opts(rest);
  if (!(o.observations > 1)) return null;
  if (passes(sr0Ann, sr0Ann, o)) return sr0Ann;
  let step = 1;
  while (!passes(sr0Ann + step, sr0Ann, o)) {
    step *= 2;
    if (step > SHARPE_SEARCH_SPAN) return null;
  }
  let lo = step === 1 ? sr0Ann : sr0Ann + step / 2; // fails
  let hi = sr0Ann + step; // passes
  for (let i = 0; i < BISECT_STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (passes(mid, sr0Ann, o)) hi = mid; else lo = mid;
  }
  return hi;
}

/**
 * Most tries N for which `srAnn` still reaches `bar` against luckThreshold(N, sd).
 * Returns { maxTries, unlimited }: maxTries 0 means it fails even as the only try;
 * unlimited means it still passes at TRIES_BUDGET_CAP tries (maxTries is then the cap).
 */
export function triesBudget({ srAnn, sd, ...rest }) {
  const o = opts(rest);
  const ok = (n) => passes(srAnn, luckThreshold(n, sd), o);
  if (!ok(1)) return { maxTries: 0, unlimited: false };
  if (ok(TRIES_BUDGET_CAP)) return { maxTries: TRIES_BUDGET_CAP, unlimited: true };
  let lo = 1;
  let hi = 2;
  while (ok(hi)) { lo = hi; hi = Math.min(hi * 2, TRIES_BUDGET_CAP); }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (ok(mid)) lo = mid; else hi = mid;
  }
  return { maxTries: lo, unlimited: false };
}

const fx = (x) => Number(x).toFixed(2);
const tries = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'try' : 'tries'}`;

/**
 * Diagnostics for a judged candidate. `n` is the trial count the verdict used (effective trials).
 * Returns numbers plus plain-language lines, so the panel, register, receipt and agent say the same thing.
 */
export function passDiagnostics({ srAnn, n, sd, sr0Ann, observations, skew = 0, kurtosis = 3, bar }) {
  const common = { observations, skew, kurtosis, bar };
  const needed = requiredSharpe({ sr0Ann, ...common });
  const budget = triesBudget({ srAnn, sd, ...common });
  const lines = [];
  lines.push(needed === null
    ? `No Sharpe up to ${fx(sr0Ann + SHARPE_SEARCH_SPAN)} would pass after ${tries(n)} with ${observations} observations.`
    : `Sharpe needed to pass after ${tries(n)}: ${fx(needed)} (you have ${fx(srAnn)}).`);
  if (budget.maxTries === 0) lines.push('This result would not pass even as the only try.');
  else if (budget.unlimited) lines.push(`This result would still pass after ${tries(TRIES_BUDGET_CAP)}.`);
  else lines.push(`This result would pass only if tries ≤ ${budget.maxTries.toLocaleString('en-US')} (now ${n.toLocaleString('en-US')}).`);
  return { requiredSharpe: needed, maxTries: budget.maxTries, maxTriesUnlimited: budget.unlimited, lines };
}
