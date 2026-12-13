// Verdict engine: pure and deterministic. Given a candidate's numbers and ledger state,
// returns VOID | FAIL | INCONCLUSIVE | PASS with plain-language reasons.
// Order: VOID -> FAIL (definitive) -> INCONCLUSIVE -> PASS.
// The engine never phrases 1 - DSR as "probability of overfitting".

import { luckThreshold, deflatedSharpe } from './dsr.js';

export const MIN_OBSERVATIONS = 60;
export const MIN_TRADES = 30;
export const DSR_BAR = 0.95;

/**
 * @param {object} input
 * @param {number} input.rawSharpeAnn          best raw Sharpe being judged (annualized)
 * @param {number} input.observations           daily observations T
 * @param {number} [input.skew=0]
 * @param {number} [input.kurtosis=3]
 * @param {number} input.trialCount             N, from the ledger
 * @param {number|null} input.trialSharpeSdAnn  SD of logged trial Sharpes; null if fewer than 2 trials
 * @param {number} [input.effectiveTrials]      optional override; ignored unless 1 <= value <= N and a reason is given
 * @param {string} [input.effectiveTrialsReason]
 * @param {boolean} input.costsIncluded
 * @param {number} input.tradeCount
 * @param {number|null} [input.holdoutSharpeAnn] null until the holdout is entered
 * @param {'valid'|'mismatch'|'trials-after-seal'|'missing'} input.sealState
 */
export function evaluateVerdict(input) {
  const N = input.trialCount;
  const reasons = [];

  // Dispersion: fall back to 1.0 with a label when the ledger has fewer than 2 trials.
  let sd;
  let dispersionLabel;
  if (input.trialSharpeSdAnn === null || input.trialSharpeSdAnn === undefined) {
    sd = 1.0;
    dispersionLabel = 'assumed dispersion';
  } else {
    sd = input.trialSharpeSdAnn;
    dispersionLabel = 'from ledger';
  }

  // Effective trials: valid override needs a reason and 1 <= value <= N; otherwise use N.
  let nEff = N;
  let effectiveNote = null;
  if (input.effectiveTrials !== undefined && input.effectiveTrials !== null) {
    const hasReason = input.effectiveTrialsReason && String(input.effectiveTrialsReason).trim();
    if (hasReason && input.effectiveTrials >= 1 && input.effectiveTrials <= N) {
      nEff = input.effectiveTrials;
      effectiveNote = input.effectiveTrialsReason;
    }
  }

  const threshold = luckThreshold(nEff, sd);
  const base = {
    trialCount: N,
    effectiveTrials: nEff,
    dispersion: sd,
    dispersionLabel,
    threshold,
    rawSharpeAnn: input.rawSharpeAnn,
    holdoutSharpeAnn: input.holdoutSharpeAnn ?? null,
  };

  // 1. VOID: the sealed record no longer matches what is being judged.
  if (input.sealState === 'mismatch') {
    return {
      ...base, verdict: 'VOID', dsr: null, confidence: null,
      reasons: ['Seal hash does not match the current parameters. The parameters changed after sealing; reseal is required.'],
    };
  }
  if (input.sealState === 'trials-after-seal') {
    return {
      ...base, verdict: 'VOID', dsr: null, confidence: null,
      reasons: [`Trials were logged after sealing (${N} now, more than at seal time). Reseal is required.`],
    };
  }

  const holdoutEntered = input.holdoutSharpeAnn !== null && input.holdoutSharpeAnn !== undefined;
  const observationsOk = input.observations >= MIN_OBSERVATIONS;

  const dsrResult = deflatedSharpe({
    srAnn: input.rawSharpeAnn,
    sr0Ann: threshold,
    observations: input.observations,
    skew: input.skew ?? 0,
    kurtosis: input.kurtosis ?? 3,
  });
  const dsrValid = dsrResult.denominatorValid;
  const detail = describeDsr(input, N, nEff, sd, threshold, dsrResult, dispersionLabel, effectiveNote);

  // 2. FAIL (definitive): failures that do not depend on the holdout being entered.
  //    A DSR shortfall counts only when the sample is long enough for the estimate to be reliable.
  const failures = [];
  if (!input.costsIncluded) failures.push('Costs are not included in the backtest.');
  if (input.tradeCount < MIN_TRADES) {
    failures.push(`Only ${input.tradeCount} trades; at least ${MIN_TRADES} are needed.`);
  }
  if (holdoutEntered && input.holdoutSharpeAnn <= 0) {
    failures.push(`Holdout Sharpe is ${input.holdoutSharpeAnn.toFixed(2)}, not above zero.`);
  }
  if (observationsOk && dsrValid && dsrResult.dsr < DSR_BAR) {
    failures.push(`Not distinguishable from luck: confidence ${pct(dsrResult.dsr)} is below the 95% bar.`);
  }
  if (failures.length > 0) {
    return {
      ...base, verdict: 'FAIL', dsr: dsrValid ? dsrResult.dsr : null, confidence: dsrValid ? dsrResult.dsr : null,
      reasons: [...failures, ...detail],
    };
  }

  // 3. INCONCLUSIVE: not enough evidence to judge yet. An unsealed candidate can FAIL above but never PASS.
  const inconclusive = [];
  if (input.sealState === 'missing') inconclusive.push('NOT SEALED — seal the criteria before the holdout.');
  if (!observationsOk) {
    inconclusive.push(`Only ${input.observations} daily observations; at least ${MIN_OBSERVATIONS} are needed.`);
  }
  if (!holdoutEntered) inconclusive.push('Holdout result has not been entered yet.');
  if (!dsrValid) {
    inconclusive.push('The skew and kurtosis make the variance term non-positive, so confidence is undefined.');
  }
  if (inconclusive.length > 0) {
    return {
      ...base, verdict: 'INCONCLUSIVE',
      dsr: dsrValid ? dsrResult.dsr : null, confidence: dsrValid ? dsrResult.dsr : null,
      reasons: [
        ...inconclusive,
        ...(dsrValid ? [`Confidence so far: ${pct(dsrResult.dsr)} (needs ≥ 95%).`] : []),
        ...detail,
      ],
    };
  }

  // 4. PASS: sealed, every hard gate clear, DSR at or above the bar.
  if (dsrResult.dsr < DSR_BAR) {
    // Unreachable in practice: the FAIL gate above already covered it. Kept as a guard.
    throw new Error('verdict invariant violated: PASS reached with DSR below the bar');
  }
  return {
    ...base, verdict: 'PASS', dsr: dsrResult.dsr, confidence: dsrResult.dsr,
    reasons: [`Beats luck: confidence ${pct(dsrResult.dsr)} clears the 95% bar.`, ...detail],
  };
}

function describeDsr(input, N, nEff, sd, threshold, dsrResult, dispersionLabel, effectiveNote) {
  const out = [
    `Raw Sharpe ${input.rawSharpeAnn.toFixed(2)} after ${N} trial${N === 1 ? '' : 's'}; luck alone would produce about ${threshold.toFixed(2)} (${dispersionLabel}, SD ${sd.toFixed(2)}).`,
  ];
  if (nEff !== N) out.push(`Effective trials ${nEff} (override: ${effectiveNote}).`);
  return out;
}

function pct(x) {
  return `${Math.round(x * 100)}%`;
}
