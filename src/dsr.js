// Deflated Sharpe Ratio (Bailey & López de Prado, 2014) and the luck threshold.
// All Sharpe inputs and outputs here are annualized unless the name says otherwise.

import { normCdf, normInv } from './stats.js';

export const EULER_MASCHERONI = 0.5772156649;
export const TRADING_DAYS = 252;

/**
 * Expected maximum Sharpe (annualized) that pure luck produces after N independent trials
 * with cross-trial Sharpe standard deviation `sd` (annualized).
 *   SR0 = sd · [(1-γ)·Φ⁻¹(1-1/N) + γ·Φ⁻¹(1-1/(N·e))]
 * N = 1 collapses to 0 (no selection, so the bar is zero and DSR reduces to PSR).
 */
export function luckThreshold(N, sd) {
  if (!Number.isInteger(N) || N < 1) throw new RangeError(`trial count must be an integer >= 1, got ${N}`);
  if (N === 1) return 0;
  const g = EULER_MASCHERONI;
  return sd * ((1 - g) * normInv(1 - 1 / N) + g * normInv(1 - 1 / (N * Math.E)));
}

/**
 * Deflated Sharpe Ratio: probability (0..1) that the true Sharpe exceeds the luck threshold.
 * Returns { dsr, sr, sr0, denominatorValid }. dsr is NaN when the variance term is non-positive.
 *   sr  = SRann / √252,  sr0 = SR0 / √252
 *   DSR = Φ( (sr - sr0)·√(T-1) / √(1 - skew·sr + ((kurt-1)/4)·sr²) )
 */
export function deflatedSharpe({ srAnn, sr0Ann, observations, skew, kurtosis }) {
  const sr = srAnn / Math.sqrt(TRADING_DAYS);
  const sr0 = sr0Ann / Math.sqrt(TRADING_DAYS);
  const varTerm = 1 - skew * sr + ((kurtosis - 1) / 4) * sr * sr;
  if (!(varTerm > 0)) return { dsr: NaN, sr, sr0, denominatorValid: false };
  const z = ((sr - sr0) * Math.sqrt(observations - 1)) / Math.sqrt(varTerm);
  return { dsr: normCdf(z), sr, sr0, denominatorValid: true };
}
