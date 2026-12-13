// Domain service for one Jira issue's strategy record.
// Storage is injected ({ get(key), set(key, value) }, both async) so this runs under
// Forge KVS in production and an in-memory map in tests. No network calls here:
// the resolver layer posts the Jira seal comment.

import { evaluateVerdict } from './engine/verdict.js';
import {
  ledgerInit, appendTrial, trialSharpeSd, sealHash, canonicalJSON, chainHash, validateOverride, GENESIS,
} from './engine/ledger.js';

export const issueStorageKey = (issueId) => `sa:issue:${issueId}`;
export const INDEX_KEY = 'sa:index';
const PANEL_RECENT = 10;

export class ValidationError extends Error {}

export function emptyIssueState() {
  return {
    author: null,
    trials: ledgerInit(),
    candidate: null,
    seal: null,
    sealHistory: [],
    holdout: null,
    override: null,
    overrideLog: [],
    verdictCache: null,
  };
}

// ---------- input parsing ----------

function num(value, name, { min = -Infinity, max = Infinity, integer = false, optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    throw new ValidationError(`${name} is required.`);
  }
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n)) throw new ValidationError(`${name} must be a number.`);
  if (integer && !Number.isInteger(n)) throw new ValidationError(`${name} must be a whole number.`);
  if (n < min || n > max) throw new ValidationError(`${name} must be between ${min} and ${max}.`);
  return n;
}

function str(value, name, { maxLength = 500, optional = false } = {}) {
  const s = value === undefined || value === null ? '' : String(value).trim();
  if (!s) {
    if (optional) return '';
    throw new ValidationError(`${name} is required.`);
  }
  if (s.length > maxLength) throw new ValidationError(`${name} must be at most ${maxLength} characters.`);
  return s;
}

function bool(value) {
  return value === true || value === 'true' || value === 'on';
}

export function parseTrial(input) {
  return {
    params: str(input.params, 'Parameters summary'),
    dataWindow: str(input.dataWindow, 'Data window', { maxLength: 100 }),
    sharpeAnn: num(input.sharpeAnn, 'Annualized Sharpe', { min: -20, max: 20 }),
    observations: num(input.observations, 'Observations', { min: 1, max: 1e6, integer: true }),
    tradeCount: num(input.tradeCount, 'Trade count', { min: 0, max: 1e7, integer: true }),
    costsIncluded: bool(input.costsIncluded),
  };
}

export function parseCandidate(input) {
  return {
    name: str(input.name, 'Strategy name', { maxLength: 120 }),
    hypothesis: str(input.hypothesis, 'Hypothesis', { maxLength: 1000 }),
    params: str(input.params, 'Parameters', { maxLength: 1000 }),
    successBar: str(input.successBar, 'Success bar', { maxLength: 200 }),
    holdoutWindow: str(input.holdoutWindow, 'Holdout window', { maxLength: 100 }),
    maxLoss: str(input.maxLoss, 'Max loss', { maxLength: 100 }),
    killSwitchOwner: str(input.killSwitchOwner, 'Kill-switch owner', { maxLength: 120 }),
    rawSharpeAnn: num(input.rawSharpeAnn, 'Raw annualized Sharpe', { min: -20, max: 20 }),
    observations: num(input.observations, 'Observations', { min: 2, max: 1e6, integer: true }),
    skew: num(input.skew ?? 0, 'Skew', { min: -50, max: 50 }),
    kurtosis: num(input.kurtosis ?? 3, 'Kurtosis', { min: 1, max: 1000 }),
    tradeCount: num(input.tradeCount, 'Trade count', { min: 0, max: 1e7, integer: true }),
    costsIncluded: bool(input.costsIncluded),
    effectiveTrials: num(input.effectiveTrials, 'Effective trials', { min: 1, integer: true, optional: true }),
    effectiveTrialsReason: str(input.effectiveTrialsReason, 'Effective-trials reason', { maxLength: 500, optional: true }),
  };
}

// ---------- derived state ----------

/** 'missing' | 'valid' | 'mismatch' | 'trials-after-seal' */
export function sealStateOf(state) {
  if (!state.seal) return 'missing';
  if (!state.candidate || sealHash(state.candidate) !== state.seal.hash) return 'mismatch';
  if (state.trials.count > state.seal.trialCountAtSeal) return 'trials-after-seal';
  return 'valid';
}

/** Verdict for the current state, or null when there is no candidate yet. */
export function computeVerdict(state) {
  const c = state.candidate;
  if (!c) return null;
  // The trial being judged counts even if it was never logged: N is at least 1.
  const trialCount = Math.max(1, state.trials.count);
  return evaluateVerdict({
    rawSharpeAnn: c.rawSharpeAnn,
    observations: c.observations,
    skew: c.skew,
    kurtosis: c.kurtosis,
    trialCount,
    trialSharpeSdAnn: trialSharpeSd(state.trials),
    effectiveTrials: c.effectiveTrials,
    effectiveTrialsReason: c.effectiveTrialsReason,
    costsIncluded: c.costsIncluded,
    tradeCount: c.tradeCount,
    holdoutSharpeAnn: state.holdout ? state.holdout.sharpeAnn : null,
    sealState: sealStateOf(state),
  });
}

/**
 * An override applies only to the exact record it was granted on: same seal hash and same
 * trial count. Any later change (new trial, reseal, parameter edit) makes it stale.
 */
export function overrideApplies(state) {
  const o = state.override;
  if (!o) return false;
  const currentSeal = state.seal ? state.seal.hash : null;
  return o.sealHashAtOverride === currentSeal && o.trialCountAtOverride === state.trials.count;
}

/** Workflow gate decision (used by the validator in step 3). Fails closed. */
export function gateDecision(state) {
  if (!state) return { allowed: false, message: 'Sealed Alpha could not read this strategy record, so the transition is blocked.' };
  const v = computeVerdict(state);
  if (!v) return { allowed: false, message: 'Sealed Alpha: no candidate recorded. Log trials and a candidate before going live.' };
  if (v.verdict === 'PASS') return { allowed: true, verdict: v.verdict };
  if (overrideApplies(state)) return { allowed: true, verdict: v.verdict, overridden: true };
  return { allowed: false, verdict: v.verdict, message: `Sealed Alpha verdict is ${v.verdict}: ${v.reasons[0]}` };
}

function indexEntry(state, verdict, at) {
  return {
    name: state.candidate ? state.candidate.name : null,
    verdict: verdict ? verdict.verdict : null,
    confidence: verdict ? verdict.confidence : null,
    trialCount: state.trials.count,
    overridden: overrideApplies(state),
    updatedAt: at,
  };
}

// ---------- service ----------

export function createService({ store, now = () => new Date().toISOString() }) {
  async function load(issueId) {
    return (await store.get(issueStorageKey(issueId))) ?? emptyIssueState();
  }

  async function save(issueId, state) {
    const at = now();
    const verdict = computeVerdict(state);
    state.verdictCache = verdict ? { verdict: verdict.verdict, confidence: verdict.confidence, at } : null;
    await store.set(issueStorageKey(issueId), state);
    const index = (await store.get(INDEX_KEY)) ?? {};
    index[issueId] = indexEntry(state, verdict, at);
    await store.set(INDEX_KEY, index);
    return state;
  }

  function view(state, viewerAccountId) {
    const verdict = computeVerdict(state);
    const sealState = sealStateOf(state);
    return {
      empty: state.trials.count === 0 && !state.candidate,
      author: state.author,
      viewerIsAuthor: !!viewerAccountId && viewerAccountId === state.author,
      trials: {
        count: state.trials.count,
        best: state.trials.best,
        sd: trialSharpeSd(state.trials),
        recent: state.trials.recent.slice(-PANEL_RECENT).reverse(),
        chainHead: state.trials.chainHead,
      },
      candidate: state.candidate,
      seal: state.seal,
      sealState,
      holdout: state.holdout ?? null,
      verdict,
      override: state.override,
      overrideActive: overrideApplies(state),
      overrideLog: state.overrideLog,
      canOverride: !!verdict && verdict.verdict !== 'PASS' && !!viewerAccountId &&
        viewerAccountId !== state.author && !overrideApplies(state),
    };
  }

  return {
    load,
    view,

    async getView(issueId, viewer) {
      return view(await load(issueId), viewer);
    },

    async logTrial(issueId, by, input) {
      const trial = parseTrial(input);
      const state = await load(issueId);
      if (!state.author) state.author = by;
      state.trials = appendTrial(state.trials, { ...trial, loggedBy: by, loggedAt: now() });
      return view(await save(issueId, state), by);
    },

    async saveCandidate(issueId, by, input) {
      const candidate = parseCandidate(input);
      const state = await load(issueId);
      if (!state.author) state.author = by;
      state.candidate = candidate;
      return view(await save(issueId, state), by);
    },

    /** Seal the candidate. Resealing clears any holdout: a holdout must follow the seal it tests. */
    async seal(issueId, by) {
      const state = await load(issueId);
      if (!state.candidate) throw new ValidationError('Save a candidate before sealing.');
      const sealed = {
        name: state.candidate.name, hypothesis: state.candidate.hypothesis, params: state.candidate.params,
        successBar: state.candidate.successBar, holdoutWindow: state.candidate.holdoutWindow,
        maxLoss: state.candidate.maxLoss, killSwitchOwner: state.candidate.killSwitchOwner,
      };
      if (state.seal) state.sealHistory = [...state.sealHistory, state.seal];
      state.seal = {
        hash: sealHash(state.candidate),
        sealedAt: now(),
        sealedBy: by,
        paramsCanonical: canonicalJSON(sealed),
        trialCountAtSeal: state.trials.count,
        comment: null,
      };
      state.holdout = null;
      await save(issueId, state);
      return { seal: state.seal, view: view(state, by) };
    },

    /** Record where the seal hash was published (Jira comment id), or that publishing failed. */
    async recordSealComment(issueId, sealHashValue, comment) {
      const state = await load(issueId);
      if (!state.seal || state.seal.hash !== sealHashValue) return null;
      state.seal.comment = comment;
      return save(issueId, state);
    },

    async enterHoldout(issueId, by, input) {
      const sharpeAnn = num(input.holdoutSharpeAnn, 'Holdout Sharpe', { min: -20, max: 20 });
      const state = await load(issueId);
      if (sealStateOf(state) !== 'valid') {
        throw new ValidationError('NOT SEALED — seal the criteria before the holdout. A valid, current seal is required.');
      }
      if (state.holdout) throw new ValidationError('A holdout result is already recorded for this seal. Reseal to test again.');
      state.holdout = { sharpeAnn, enteredBy: by, enteredAt: now(), sealHash: state.seal.hash };
      return view(await save(issueId, state), by);
    },

    async recordOverride(issueId, by, input) {
      const reason = str(input.reason, 'Override reason', { maxLength: 1000 });
      const state = await load(issueId);
      const verdict = computeVerdict(state);
      if (!verdict) throw new ValidationError('Nothing to override: no candidate recorded.');
      if (verdict.verdict === 'PASS') throw new ValidationError('The verdict is PASS; no override is needed.');
      const check = validateOverride({ author: state.author, approver: by, reason });
      if (!check.ok) throw new ValidationError(`Override refused: ${check.error}.`);
      const at = now();
      const body = {
        by, reason, at, verdict: verdict.verdict,
        sealHashAtOverride: state.seal ? state.seal.hash : null,
        trialCountAtOverride: state.trials.count,
      };
      const prev = state.overrideLog.length ? state.overrideLog[state.overrideLog.length - 1].hash : GENESIS;
      const entry = { ...body, hash: chainHash(prev, body) };
      state.override = entry;
      state.overrideLog = [...state.overrideLog, entry];
      return view(await save(issueId, state), by);
    },

    /** Replace this issue's record with demo data. Returns { view, seal } (seal to publish, if any). */
    async loadDemo(issueId, viewer, buildDemo) {
      const state = buildDemo(now);
      await save(issueId, state);
      return { view: view(state, viewer), seal: state.seal };
    },
  };
}
