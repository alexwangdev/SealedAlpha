// What it would take to pass: the DSR test run backwards. Pure and deterministic.
//   F6 requiredSharpe: the lowest annualized Sharpe that reaches the confidence bar at N tries.
//   F6 triesBudget:    the most tries after which this Sharpe would still reach the bar.
//   F7 minTrackRecord: the daily observations this Sharpe needs to reach the bar against the
//                      luck threshold (minimum track record length, Bailey & López de Prado 2012).
//   harveyLiuHaircut:  a second, independent method (Harvey & Liu 2015): the Sharpe left after a
//                      multiple-testing adjustment of its p-value.
// All three are checked against the deflatedSharpe() the verdict uses, so they agree with it.

import { luckThreshold, deflatedSharpe, TRADING_DAYS } from './dsr.js';
import { normInv, normCdf } from './stats.js';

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

/**
 * Minimum track record length: the fewest daily observations T at which srAnn reaches `bar`
 * against the luck threshold sr0Ann. From the DSR formula,
 *   T* = 1 + (1 - skew·sr + ((kurt-1)/4)·sr²) · (Φ⁻¹(bar) / (sr - sr0))²   (per-period sr, sr0)
 * and the answer is ceil(T*), at least 2. null when sr does not beat sr0 (no length is enough)
 * or the variance term is not positive.
 */
export function minTrackRecord({ srAnn, sr0Ann, skew = 0, kurtosis = 3, bar }) {
  const sr = srAnn / Math.sqrt(TRADING_DAYS);
  const sr0 = sr0Ann / Math.sqrt(TRADING_DAYS);
  const varTerm = 1 - skew * sr + ((kurtosis - 1) / 4) * sr * sr;
  if (!(varTerm > 0)) return null;
  const z = normInv(bar);
  if (z <= 0) return sr >= sr0 ? 2 : null;
  if (!(sr > sr0)) return null;
  const tStar = 1 + varTerm * (z / (sr - sr0)) ** 2;
  // Guard float error at the boundary: step down while the shorter record still passes.
  let t = Math.max(2, Math.ceil(tStar));
  while (t > 2 && deflatedSharpe({ srAnn, sr0Ann, observations: t - 1, skew, kurtosis }).dsr >= bar) t -= 1;
  while (deflatedSharpe({ srAnn, sr0Ann, observations: t, skew, kurtosis }).dsr < bar) t += 1;
  return t;
}

/**
 * Harvey & Liu (2015) haircut Sharpe for the best of n tries.
 *   t = SR · √(T/252)  →  two-sided p = 2·(1 − Φ(|t|))  →  p_adj = min(1, n·p)
 *   SR_adj = Φ⁻¹(1 − p_adj/2) / √(T/252),  haircut = 1 − SR_adj / SR
 * For the smallest p-value of n, Holm's adjustment equals Bonferroni's, so this is exact for the
 * best trial without needing the others. Treats the tries as independent (conservative when they
 * are correlated). A Sharpe at or below zero is cut entirely.
 */
export function harveyLiuHaircut({ srAnn, observations, n }) {
  const years = observations / TRADING_DAYS;
  if (!(srAnn > 0) || !(years > 0)) return { adjustedSharpe: 0, haircut: 1, pValue: 1, adjustedPValue: 1 };
  const t = srAnn * Math.sqrt(years);
  const p = Math.min(1, 2 * (1 - normCdf(t)));
  const pAdj = Math.min(1, n * p);
  // Clamp to [0, srAnn]: Φ⁻¹ is accurate to about 1e-9, which must not show as a negative haircut.
  const adjusted = pAdj >= 1 ? 0 : Math.min(srAnn, Math.max(0, normInv(1 - pAdj / 2) / Math.sqrt(years)));
  return { adjustedSharpe: adjusted, haircut: 1 - adjusted / srAnn, pValue: p, adjustedPValue: pAdj };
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
  const minDays = minTrackRecord({ srAnn, sr0Ann, skew, kurtosis, bar });
  const moreDays = minDays === null ? null : Math.max(0, minDays - observations);
  if (minDays === null) {
    lines.push(`At Sharpe ${fx(srAnn)} no track record is long enough: it does not beat the luck threshold ${fx(sr0Ann)}.`);
  } else if (moreDays === 0) {
    lines.push(`Track record long enough: about ${minDays.toLocaleString('en-US')} days are needed at this Sharpe; it has ${observations.toLocaleString('en-US')}.`);
  } else {
    lines.push(`Needs about ${minDays.toLocaleString('en-US')} days of track record at this Sharpe: about ${moreDays.toLocaleString('en-US')} more days (it has ${observations.toLocaleString('en-US')}).`);
  }
  const hl = harveyLiuHaircut({ srAnn, observations, n });
  lines.push(hl.adjustedSharpe === 0
    ? `Second method (Harvey–Liu): after ${tries(n)}, nothing of the ${fx(srAnn)} Sharpe survives the multiple-testing adjustment.`
    : `Second method (Harvey–Liu): after ${tries(n)}, ${fx(srAnn)} is worth about ${fx(hl.adjustedSharpe)} (a ${Math.round(hl.haircut * 100)}% haircut).`);
  return {
    requiredSharpe: needed, maxTries: budget.maxTries, maxTriesUnlimited: budget.unlimited,
    minTrackRecordDays: minDays, moreDaysNeeded: moreDays,
    haircutSharpe: hl.adjustedSharpe, haircut: hl.haircut, lines,
  };
}
