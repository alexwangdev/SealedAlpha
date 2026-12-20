// Governance policy: the thresholds the verdict is computed under. Set by a Jira admin on the
// Sealed Alpha admin page; stored in Forge storage under POLICY_KEY. Pure helpers only.
//
// Changing the policy never rewrites a past verdict silently: verdicts are always computed live
// under the current policy, every policy change is kept in a history list, and the audit receipt
// records the policy it was computed under.

import { ValidationError } from './errors.js';
import { DSR_BAR, MIN_TRADES, MIN_OBSERVATIONS, barText } from './engine/verdict.js';

export const POLICY_KEY = 'sa:policy';
export const POLICY_HISTORY_LIMIT = 50;
/** Overriding a FAIL that took more tries than this needs two approvers. */
export const QUORUM_THRESHOLD = 500;
export const DEFAULT_POLICY = Object.freeze({
  confidenceBar: DSR_BAR, minTrades: MIN_TRADES, minObservations: MIN_OBSERVATIONS, quorumThreshold: QUORUM_THRESHOLD,
});

export const POLICY_BOUNDS = {
  confidencePct: [50, 99.9],
  minTrades: [1, 100000],
  minObservations: [2, 100000],
  quorumThreshold: [0, 100000],
};

/**
 * One-click starting points for the admin page. Each sets existing fields only, in the units
 * parsePolicyInput takes. A sealed candidate and a holdout are always required for a PASS, under
 * every policy, so "holdout required" needs no field of its own. Presets leave quorumThreshold as it is.
 */
export const POLICY_PRESETS = Object.freeze({
  propFirm: {
    label: 'Prop firm',
    note: '90% confidence, at least 30 trades and 60 observations.',
    values: { confidencePct: 90, minTrades: 30, minObservations: 60 },
  },
  bankModelRisk: {
    label: 'Bank model risk',
    note: '95% confidence, at least 30 trades and 60 observations. The same as the default.',
    values: { confidencePct: 95, minTrades: 30, minObservations: 60 },
  },
  research: {
    label: 'Research',
    note: 'The lowest bars allowed, for recording only. The gate still reads the verdict, and a PASS at 50% is weak evidence, so do not use it where the gate guards live trading.',
    values: {
      confidencePct: POLICY_BOUNDS.confidencePct[0],
      minTrades: POLICY_BOUNDS.minTrades[0],
      minObservations: POLICY_BOUNDS.minObservations[0],
    },
  },
});

/** The effective thresholds from a stored policy record (or defaults when none is stored). */
export function normalizePolicy(stored) {
  const p = stored && stored.current ? stored.current : stored;
  if (!p) return { ...DEFAULT_POLICY };
  const out = {
    confidenceBar: Number.isFinite(p.confidenceBar) ? p.confidenceBar : DEFAULT_POLICY.confidenceBar,
    minTrades: Number.isInteger(p.minTrades) ? p.minTrades : DEFAULT_POLICY.minTrades,
    minObservations: Number.isInteger(p.minObservations) ? p.minObservations : DEFAULT_POLICY.minObservations,
    quorumThreshold: Number.isInteger(p.quorumThreshold) ? p.quorumThreshold : DEFAULT_POLICY.quorumThreshold,
  };
  if (p.updatedAt) out.updatedAt = p.updatedAt;
  if (p.updatedBy) out.updatedBy = p.updatedBy;
  return out;
}

function bounded(value, name, [min, max], integer) {
  const raw = value === undefined || value === null ? '' : String(value).trim();
  if (!raw) throw new ValidationError(`${name} is required.`);
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new ValidationError(`${name} must be a number.`);
  if (integer && !Number.isInteger(n)) throw new ValidationError(`${name} must be a whole number.`);
  if (n < min || n > max) throw new ValidationError(`${name} must be between ${min} and ${max}.`);
  return n;
}

/**
 * Validate admin input: { confidencePct, minTrades, minObservations, quorumThreshold? } → thresholds.
 * A missing quorumThreshold keeps the current one, so a preset never changes it by accident.
 */
export function parsePolicyInput(input, current = DEFAULT_POLICY) {
  const i = input || {};
  const pctValue = bounded(i.confidencePct, 'Confidence bar (%)', POLICY_BOUNDS.confidencePct, false);
  return {
    confidenceBar: Math.round(pctValue * 10) / 1000,
    minTrades: bounded(i.minTrades, 'Minimum trades', POLICY_BOUNDS.minTrades, true),
    minObservations: bounded(i.minObservations, 'Minimum observations', POLICY_BOUNDS.minObservations, true),
    quorumThreshold: i.quorumThreshold === undefined
      ? current.quorumThreshold
      : bounded(i.quorumThreshold, 'Second-approver threshold', POLICY_BOUNDS.quorumThreshold, true),
  };
}

/** New stored record after a change: current policy plus an append-only history of changes. */
export function nextPolicyRecord(stored, thresholds, by, at) {
  const previous = normalizePolicy(stored);
  const history = (stored && Array.isArray(stored.history)) ? stored.history : [];
  const entry = { ...thresholds, by, at, previous };
  return {
    current: { ...thresholds, updatedBy: by, updatedAt: at },
    history: [...history, entry].slice(-POLICY_HISTORY_LIMIT),
  };
}

export function isDefaultPolicy(p) {
  return p.confidenceBar === DEFAULT_POLICY.confidenceBar && p.minTrades === DEFAULT_POLICY.minTrades &&
    p.minObservations === DEFAULT_POLICY.minObservations && p.quorumThreshold === DEFAULT_POLICY.quorumThreshold;
}

/** "Policy: confidence ≥ 95% · trades ≥ 30 · observations ≥ 60 · 2 approvers to override a FAIL above 500 tries" */
export function policyLine(p) {
  return `Policy: confidence ≥ ${barText(p.confidenceBar)} · trades ≥ ${p.minTrades} · observations ≥ ${p.minObservations} · 2 approvers to override a FAIL above ${p.quorumThreshold} tries`;
}
