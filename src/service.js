// Domain service for one Jira issue's strategy record.
// Storage is injected ({ get(key), set(key, value) }, both async) so this runs under
// Forge KVS in production and an in-memory map in tests. No network calls here:
// the resolver layer posts the Jira seal comment.

import { evaluateVerdict } from './engine/verdict.js';
import {
  ledgerInit, appendTrial, trialSharpeSd, sealHash, canonicalJSON, chainHash, validateOverride, verifyChain, GENESIS, sealedFields,
} from './engine/ledger.js';
import { parseWindow, checkHoldout, WINDOW_EXAMPLE } from './engine/windows.js';

export const issueStorageKey = (issueId) => `sa:issue:${issueId}`;
export const INDEX_KEY = 'sa:index';
/** Agent readiness checks live beside the record, not in it: a check must never race a trial write. */
export const checksStorageKey = (issueId) => `sa:checks:${issueId}`;
export const CHECKS_LIMIT = 20;
const PANEL_CHECKS = 5;
const PANEL_RECENT = 10;

import { ValidationError } from './errors.js';
import { POLICY_KEY, DEFAULT_POLICY, normalizePolicy } from './policy.js';

export { ValidationError };

/** Issue reference: a bare id (string or number) or { id, key }. */
export function issueRef(issue) {
  if (issue && typeof issue === 'object') return { id: String(issue.id), key: issue.key ? String(issue.key) : null };
  return { id: String(issue), key: null };
}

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

/** A required date window: two dates in order, for example 2021-01-04..2023-12-29. */
function windowText(value, name) {
  const s = str(value, name, { maxLength: 100 });
  if (!parseWindow(s)) throw new ValidationError(`${name} must be two dates in order, for example ${WINDOW_EXAMPLE}.`);
  return s;
}

export function parseCandidate(input) {
  return {
    name: str(input.name, 'Strategy name', { maxLength: 120 }),
    hypothesis: str(input.hypothesis, 'Hypothesis', { maxLength: 1000 }),
    params: str(input.params, 'Parameters', { maxLength: 1000 }),
    successBar: str(input.successBar, 'Success bar', { maxLength: 200 }),
    inSampleWindow: windowText(input.inSampleWindow, 'In-sample window'),
    holdoutWindow: windowText(input.holdoutWindow, 'Holdout window'),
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

export const SEALED_FIELDS = [
  ['name', 'Name'], ['hypothesis', 'Hypothesis'], ['params', 'Parameters'], ['successBar', 'Success bar'],
  ['inSampleWindow', 'In-sample window'], ['holdoutWindow', 'Holdout window'], ['maxLoss', 'Max loss'], ['killSwitchOwner', 'Kill-switch owner'],
];

/** Sealed fields whose current value differs from what was sealed: [{ field, label, was, now }]. */
export function sealedChanges(seal, candidate) {
  if (!seal || !candidate) return [];
  let sealed;
  try { sealed = JSON.parse(seal.paramsCanonical); } catch (e) { return []; }
  return SEALED_FIELDS
    .filter(([k]) => (sealed[k] ?? '') !== (candidate[k] ?? ''))
    .map(([k, label]) => ({ field: k, label, was: sealed[k] ?? null, now: candidate[k] ?? null }));
}

/** Verdict for the current state, or null when there is no candidate yet. */
export function computeVerdict(state, policy = DEFAULT_POLICY) {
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
    holdoutCheck: checkHoldout({
      inSampleWindow: c.inSampleWindow,
      holdoutWindow: c.holdoutWindow,
      sealedAt: state.seal ? state.seal.sealedAt : null,
      holdoutEnteredAt: state.holdout ? state.holdout.enteredAt : null,
    }),
    policy: policy || DEFAULT_POLICY,
  });
}

/**
 * Where the override stands under the current policy.
 *
 * An approval applies only to the exact record it was granted on: same seal hash and same trial
 * count. Any later change (new trial, reseal) makes it stale. One approval is enough, except for a
 * record with more tries than policy.quorumThreshold: that needs two different approvers, whatever
 * the verdict, so turning a FAIL into a VOID or INCONCLUSIVE never lowers the bar. The
 * author never counts, and neither does a second approval by the same person.
 *
 * Returns { required, approvals, met, line }. approvals holds the current log entries, one per
 * approver; line is the text for an override that still needs someone, or null.
 */
export function overrideStatus(state, policy = DEFAULT_POLICY) {
  const pol = normalizePolicy(policy);
  const verdict = computeVerdict(state, pol);
  const required = verdict && verdict.verdict !== 'PASS' && state.trials.count > pol.quorumThreshold ? 2 : 1;
  const sealHashNow = state.seal ? state.seal.hash : null;
  const current = (o) => o.sealHashAtOverride === sealHashNow && o.trialCountAtOverride === state.trials.count;
  const byApprover = new Map();
  if (state.override && current(state.override)) {
    for (const o of state.overrideLog) if (current(o) && o.by !== state.author) byApprover.set(o.by, o);
  }
  const approvals = [...byApprover.values()];
  const met = approvals.length >= required;
  const line = !met && approvals.length
    ? `Override ${approvals.length}/${required} — needs one more independent approver`
    : null;
  return { required, approvals, met, line };
}

/** 'ACTIVE' (counts, gate open) | 'PENDING' (counts, needs one more) | 'STALE' (no longer counts). */
export function overrideEntryStatus(status, entry) {
  if (!status.approvals.some((o) => o.hash === entry.hash)) return 'STALE';
  return status.met ? 'ACTIVE' : 'PENDING';
}

/** Whether a complete override is in force: enough approvers, on this exact record. */
export const overrideApplies = (state, policy = DEFAULT_POLICY) => overrideStatus(state, policy).met;

/** Workflow gate decision (used by the validator in step 3). Fails closed. */
export function gateDecision(state, policy = DEFAULT_POLICY) {
  if (!state) return { allowed: false, message: 'Sealed Alpha could not read this strategy record, so the transition is blocked.' };
  const v = computeVerdict(state, policy);
  if (!v) return { allowed: false, message: 'Sealed Alpha: no candidate recorded. Log trials and a candidate before going live.' };
  if (v.verdict === 'PASS') return { allowed: true, verdict: v.verdict };
  const o = overrideStatus(state, policy);
  if (o.met) return { allowed: true, verdict: v.verdict, overridden: true };
  const quorum = o.line ? ` ${o.line}.` : o.required > 1 ? ' After this many tries, an override needs 2 independent approvers.' : '';
  return { allowed: false, verdict: v.verdict, message: `Sealed Alpha verdict is ${v.verdict}: ${v.reasons[0]}${quorum}` };
}

/**
 * Audit of what is stored: the recent trial segment must link to its checkpoint and to the
 * ledger head, and the override log must chain from GENESIS. Read-only.
 */
export function auditChains(state) {
  const t = state.trials;
  const trials = verifyChain(t.recent, t.chainHead, { baseHash: t.baseHash ?? GENESIS, baseCount: t.baseCount ?? 0 });
  let overrides = { ok: true, count: state.overrideLog.length };
  let prev = GENESIS;
  for (let i = 0; i < state.overrideLog.length; i++) {
    const { hash, ...body } = state.overrideLog[i];
    prev = chainHash(prev, body);
    if (hash !== prev) { overrides = { ok: false, brokenAt: i + 1, reason: 'override entry altered' }; break; }
  }
  return {
    ok: trials.ok && overrides.ok,
    trials: {
      ...trials,
      checkpointCount: t.baseCount ?? 0,
      checkpointHash: t.baseHash ?? GENESIS,
      unverifiableBeforeCheckpoint: t.baseCount ?? 0,
    },
    overrides,
  };
}

/** One register row, computed live from the stored record (same functions as the panel). */
export function registerRow(issue, state, policy) {
  const verdict = computeVerdict(state, policy);
  const audit = auditChains(state);
  const override = overrideStatus(state, policy);
  return {
    issueId: issue.id,
    issueKey: issue.key,
    name: state.candidate ? state.candidate.name : null,
    tries: state.trials.count,
    rawSharpeAnn: state.candidate ? state.candidate.rawSharpeAnn : null,
    threshold: verdict ? verdict.threshold : null,
    confidence: verdict ? verdict.confidence : null,
    requiredSharpe: verdict && verdict.diagnostics ? verdict.diagnostics.requiredSharpe : null,
    maxTries: verdict && verdict.diagnostics ? verdict.diagnostics.maxTries : null,
    maxTriesUnlimited: Boolean(verdict && verdict.diagnostics && verdict.diagnostics.maxTriesUnlimited),
    verdict: verdict ? verdict.verdict : null,
    sealState: sealStateOf(state),
    overrideActive: override.met,
    overridePending: override.line ? `${override.approvals.length}/${override.required}` : null,
    overrideCount: state.overrideLog.length,
    demo: state.demo === true,
    audit,
  };
}

const VERDICT_RANK = { VOID: 0, FAIL: 1, INCONCLUSIVE: 2, PASS: 3 };

/**
 * Worst first: confidence ascending. Rows without a confidence (VOID, no candidate,
 * undefined DSR) come before any number; ties break on verdict severity, then key.
 */
export function sortRegister(rows) {
  const conf = (r) => (r.confidence === null || r.confidence === undefined || Number.isNaN(r.confidence) ? -Infinity : r.confidence);
  return [...rows].sort((a, b) =>
    conf(a) - conf(b) ||
    (VERDICT_RANK[a.verdict] ?? -1) - (VERDICT_RANK[b.verdict] ?? -1) ||
    String(a.issueKey ?? a.issueId).localeCompare(String(b.issueKey ?? b.issueId), 'en', { numeric: true }));
}

function indexEntry(state, verdict, at, policy) {
  return {
    issueKey: state.issueKey ?? null,
    name: state.candidate ? state.candidate.name : null,
    verdict: verdict ? verdict.verdict : null,
    confidence: verdict ? verdict.confidence : null,
    trialCount: state.trials.count,
    overridden: overrideApplies(state, policy),
    demo: state.demo === true,
    updatedAt: at,
  };
}

// ---------- service ----------

function isEmptyRecord(state) {
  return state.trials.count === 0 && !state.candidate && !state.seal && !state.override;
}

/**
 * onSaved(issueRef, state, verdict) runs after every save (the Forge layer writes the JQL issue
 * property there). It must never fail the save: errors are caught and logged.
 */
export function createService({ store, now = () => new Date().toISOString(), onSaved = null, onCleared = null }) {
  async function load(issue) {
    return (await store.get(issueStorageKey(issueRef(issue).id))) ?? emptyIssueState();
  }

  async function policy() {
    return normalizePolicy(await store.get(POLICY_KEY));
  }

  async function save(issue, state, pol) {
    const ref = issueRef(issue);
    const at = now();
    if (ref.key) state.issueKey = ref.key;
    const effective = pol ?? await policy();
    const verdict = computeVerdict(state, effective);
    state.verdictCache = verdict ? { verdict: verdict.verdict, confidence: verdict.confidence, at } : null;
    await store.set(issueStorageKey(ref.id), state);
    const index = (await store.get(INDEX_KEY)) ?? {};
    index[ref.id] = indexEntry(state, verdict, at, effective);
    await store.set(INDEX_KEY, index);
    if (onSaved) {
      try {
        await onSaved(ref, state, verdict);
      } catch (e) {
        console.error('Sealed Alpha: onSaved hook failed', e && e.message);
      }
    }
    return state;
  }

  async function saveAndView(issue, state, by) {
    const pol = await policy();
    await save(issue, state, pol);
    return fullView(issue, state, by, pol);
  }

  async function agentChecks(issue) {
    return (await store.get(checksStorageKey(issueRef(issue).id))) ?? [];
  }

  /** The panel's view: the record plus the latest agent checks, newest first. */
  async function fullView(issue, state, viewer, pol) {
    return { ...view(state, viewer, pol), agentChecks: (await agentChecks(issue)).slice(-PANEL_CHECKS).reverse() };
  }

  function view(state, viewerAccountId, pol = DEFAULT_POLICY) {
    const verdict = computeVerdict(state, pol);
    const sealState = sealStateOf(state);
    const override = overrideStatus(state, pol);
    return {
      empty: state.trials.count === 0 && !state.candidate,
      demo: state.demo === true,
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
      sealChanges: sealState === 'mismatch' ? sealedChanges(state.seal, state.candidate) : [],
      holdout: state.holdout ?? null,
      verdict,
      override: state.override,
      overrideActive: override.met,
      overrideRequired: override.required,
      overrideLine: override.line,
      overrideLog: state.overrideLog.map((o) => ({ ...o, status: overrideEntryStatus(override, o) })),
      policy: pol,
      canOverride: !!verdict && verdict.verdict !== 'PASS' && !!viewerAccountId &&
        viewerAccountId !== state.author && !override.met &&
        !override.approvals.some((o) => o.by === viewerAccountId),
    };
  }

  return {
    load,
    view,
    policy,

    /** The stored index: { [issueId]: { issueKey, name, verdict, ... } }. */
    async index() {
      return (await store.get(INDEX_KEY)) ?? {};
    },

    /** Register rows for the given issues (already filtered to what the viewer can see), worst first. */
    async register(issues) {
      const pol = await policy();
      const rows = [];
      for (const issue of issues) {
        const state = await store.get(issueStorageKey(issueRef(issue).id));
        if (state) rows.push(registerRow(issueRef(issue), state, pol));
      }
      return sortRegister(rows);
    },

    /**
     * After a policy change: recompute every indexed record's cached verdict, index entry and JQL
     * property under the new policy. Trial ledgers, seals and overrides are not touched.
     */
    async refreshAll(limit = 500) {
      const index = (await store.get(INDEX_KEY)) ?? {};
      const ids = Object.keys(index).slice(0, limit);
      const pol = await policy();
      let refreshed = 0;
      for (const id of ids) {
        const state = await store.get(issueStorageKey(id));
        if (!state) continue;
        await save({ id, key: state.issueKey ?? null }, state, pol);
        refreshed++;
      }
      return { refreshed, total: Object.keys(index).length };
    },

    async getView(issueId, viewer) {
      return fullView(issueId, await load(issueId), viewer, await policy());
    },

    agentChecks,

    /** Keep a receipt of one check-strategy-ready call. The oldest is dropped past CHECKS_LIMIT. */
    async recordAgentCheck(issueId, { by, label, ready, verdict, tries, confidencePct }) {
      const entry = {
        at: now(), by, label: label || null, ready: !!ready, verdict: verdict ?? null, tries, confidencePct: confidencePct ?? null,
      };
      await store.set(checksStorageKey(issueRef(issueId).id), [...(await agentChecks(issueId)), entry].slice(-CHECKS_LIMIT));
      return entry;
    },

    async logTrial(issueId, by, input) {
      const trial = parseTrial(input);
      const state = await load(issueId);
      if (!state.author) state.author = by;
      state.trials = appendTrial(state.trials, { ...trial, loggedBy: by, loggedAt: now() });
      return saveAndView(issueId, state, by);
    },

    /**
     * Append already-validated trials in order, then save once (aggregates update once).
     * Callers validate the whole batch first (src/batch.js), so this never half-applies.
     */
    async logTrials(issueId, by, trials) {
      if (!Array.isArray(trials) || !trials.length) throw new ValidationError('No trials to log.');
      const state = await load(issueId);
      if (!state.author) state.author = by;
      const at = now();
      let ledger = state.trials;
      for (const t of trials) ledger = appendTrial(ledger, { ...parseTrial(t), loggedBy: by, loggedAt: at });
      state.trials = ledger;
      return saveAndView(issueId, state, by);
    },

    async saveCandidate(issueId, by, input) {
      const candidate = parseCandidate(input);
      const state = await load(issueId);
      if (!state.author) state.author = by;
      state.candidate = candidate;
      return saveAndView(issueId, state, by);
    },

    /** Seal the candidate. Resealing clears any holdout: a holdout must follow the seal it tests. */
    async seal(issueId, by) {
      const state = await load(issueId);
      if (!state.candidate) throw new ValidationError('Save a candidate before sealing.');
      const sealed = sealedFields(state.candidate);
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
      const v = await saveAndView(issueId, state, by);
      return { seal: state.seal, view: v };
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
      return saveAndView(issueId, state, by);
    },

    async recordOverride(issueId, by, input) {
      const reason = str(input.reason, 'Override reason', { maxLength: 1000 });
      const state = await load(issueId);
      const pol = await policy();
      const verdict = computeVerdict(state, pol);
      if (!verdict) throw new ValidationError('Nothing to override: no candidate recorded.');
      if (verdict.verdict === 'PASS') throw new ValidationError('The verdict is PASS; no override is needed.');
      const check = validateOverride({ author: state.author, approver: by, reason });
      if (!check.ok) throw new ValidationError(`Override refused: ${check.error}.`);
      const status = overrideStatus(state, pol);
      if (status.required > 1 && status.approvals.some((o) => o.by === by)) {
        throw new ValidationError('Override refused: you already approved this record. It needs a different independent approver.');
      }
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
      return saveAndView(issueId, state, by);
    },

    /**
     * Put a demo story on this issue. Only on an empty record or over another demo: a real ledger
     * is append-only and is never replaced. Returns { view, seal } (seal to publish, if any).
     */
    async loadDemo(issueId, viewer, buildDemo) {
      const existing = await load(issueId);
      if (!isEmptyRecord(existing) && existing.demo !== true) {
        throw new ValidationError('This work item has a real ledger, and real trials are never replaced. Load demo stories on a new work item. Nothing was changed.');
      }
      const state = buildDemo(now);
      state.demo = true;
      await store.set(checksStorageKey(issueRef(issueId).id), []);
      return { view: await saveAndView(issueId, state, viewer), seal: state.seal };
    },

    /**
     * Remove every demo record (and only demo records) from storage and the index. Real records
     * are untouched. onCleared(ref) runs for each (the Forge layer removes the JQL property there).
     */
    async clearDemo() {
      const index = (await store.get(INDEX_KEY)) ?? {};
      const cleared = [];
      for (const id of Object.keys(index)) {
        const state = await store.get(issueStorageKey(id));
        if (!state || state.demo !== true) continue;
        await store.delete(issueStorageKey(id));
        await store.delete(checksStorageKey(id));
        delete index[id];
        cleared.push({ id, key: state.issueKey ?? null });
      }
      await store.set(INDEX_KEY, index);
      for (const ref of cleared) {
        if (!onCleared) break;
        try {
          await onCleared(ref);
        } catch (e) {
          console.error('Sealed Alpha: onCleared hook failed', e && e.message);
        }
      }
      return { cleared };
    },
  };
}
