// Shared handlers for the Rovo agent actions and the MCP tools (src/rovo.js wires them to Forge).
// Pure apart from injected dependencies, so they are unit-tested without Forge.
//
// Security: inputs (including the issue key) come from an agent and are never trusted for
// authorization. The caller's accountId comes from the Forge invocation context, and every call
// first checks, as that user, that they can see the issue (and edit it, for log-trial).
// Anything that cannot be checked is refused.

import { ValidationError, computeVerdict, gateDecision, overrideStatus, sealStateOf } from './service.js';
import { trialSharpeSd } from './engine/ledger.js';
import { parseTrialBatch } from './batch.js';
import { DEFAULT_POLICY, policyLine } from './policy.js';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,99}-[1-9][0-9]{0,17}$/;

/** accountId of the person invoking the action. Never taken from the payload. */
export function callerOf(context) {
  const c = context || {};
  return (c.principal && c.principal.accountId) || c.accountId || null;
}

/** Issue key from the explicit input, else from the Jira context Rovo passes when opened on an issue. */
export function issueKeyOf(payload) {
  const p = payload || {};
  const raw = p.issueKey ?? (p.context && p.context.jira && p.context.jira.issueKey);
  const key = raw === undefined || raw === null ? '' : String(raw).trim().toUpperCase();
  if (!key) throw new ValidationError('Which Jira work item? Pass issueKey, for example SAG-1.');
  if (!ISSUE_KEY.test(key)) throw new ValidationError(`"${raw}" is not a Jira work item key (expected something like SAG-1).`);
  return key;
}

/** The name an agent gives itself. Self-reported, so it is shown as such and never used for access. */
export function agentLabelOf(payload) {
  const raw = (payload || {}).agentName;
  if (raw === undefined || raw === null) return null;
  return String(raw).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, 60) || null;
}

/** One line for the Jira comment that records a readiness check. */
export function checkCommentText(c) {
  const confidence = c.confidencePct === null ? 'no confidence figure' : `confidence ${c.confidencePct}%`;
  return `Sealed Alpha agent check: ${c.ready ? 'READY' : 'NOT READY'}. Verdict ${c.verdict ?? 'none'}, ${c.tries} ${c.tries === 1 ? 'try' : 'tries'}, ${confidence}.${c.label ? ` Agent: ${c.label} (self-reported).` : ''}`;
}

const pct = (x) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 100));
const r2 = (x) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 100) / 100);

const SEAL_TEXT = {
  missing: 'NOT SEALED — seal the criteria before the holdout.',
  valid: 'SEALED — criteria fixed before the holdout.',
  mismatch: 'SEAL BROKEN — parameters changed after sealing.',
  'trials-after-seal': 'SEAL STALE — trials were logged after sealing; reseal required.',
};

/** Plain, agent-friendly summary of one record. Read-only. */
export function summarize(issueKey, state, policy = DEFAULT_POLICY) {
  const verdict = computeVerdict(state, policy);
  const sealState = sealStateOf(state);
  const tries = state.trials.count;
  const override = overrideStatus(state, policy);
  const base = {
    issueKey,
    howManyTries: tries,
    answer: `It took ${tries} logged ${tries === 1 ? 'try' : 'tries'}.`,
    bestLoggedSharpe: tries ? r2(state.trials.best) : null,
    trialSharpeDispersion: r2(trialSharpeSd(state.trials)),
    seal: SEAL_TEXT[sealState],
    holdoutSharpe: state.holdout ? r2(state.holdout.sharpeAnn) : null,
    override: state.override
      ? {
        active: override.met,
        approvers: override.approvals.length,
        approversNeeded: override.required,
        reason: state.override.reason,
        at: state.override.at,
        note: override.met
          ? `${override.approvals.length > 1 ? `${override.approvals.length} independent approvers` : 'An independent approver'} overrode the gate. The verdict itself is unchanged.`
          : override.line
            ? `${override.line}. The gate stays closed until then.`
            : 'An earlier override no longer applies: the record changed after it was granted.',
      }
      : null,
    ledgerHead: state.trials.chainHead,
    limitation: 'Only logged trials are counted. Unlogged backtests are invisible to this ledger.',
  };
  if (!verdict) {
    return { ...base, verdict: null, reasons: ['No candidate recorded yet: log trials and a candidate first.'] };
  }
  return {
    ...base,
    verdict: verdict.verdict,
    candidate: state.candidate.name,
    rawSharpe: r2(state.candidate.rawSharpeAnn),
    luckThreshold: r2(verdict.threshold),
    confidenceItBeatsLuckPct: pct(verdict.confidence),
    needsPct: Math.round(policy.confidenceBar * 1000) / 10,
    policy: policyLine(policy),
    whatItWouldTake: verdict.diagnostics ? verdict.diagnostics.lines : [],
    trialsLogged: verdict.trialCount,
    effectiveTrialsUsed: verdict.effectiveTrials,
    reasons: verdict.reasons,
  };
}

function empty(state) {
  return !state || (state.trials.count === 0 && !state.candidate);
}

/**
 * deps: {
 *   service,                                   // createService(...)
 *   resolveIssue(key) -> { id, key } | null,   // as the CALLER: null if they cannot see it
 *   canEdit(issueId) -> boolean,               // as the CALLER
 *   canComment(issueId) -> boolean,            // as the CALLER (optional, with postComment)
 *   postComment(issueId, text),                // as the app (optional)
 * }
 */
export function createActions(deps) {
  const { service, resolveIssue, canEdit, canComment, postComment } = deps;

  async function visibleIssue(payload, context) {
    const caller = callerOf(context);
    if (!caller) throw new ValidationError('Sealed Alpha could not identify who is asking, so it will not answer.');
    const key = issueKeyOf(payload);
    let issue;
    try {
      issue = await resolveIssue(key);
    } catch (e) {
      throw new ValidationError(`Sealed Alpha could not check access to ${key}, so it will not answer.`);
    }
    if (!issue || !issue.id) throw new ValidationError(`${key} was not found, or you do not have permission to see it.`);
    return { caller, key: issue.key || key, issueId: String(issue.id) };
  }

  async function editableIssue(payload, context, refusal) {
    const found = await visibleIssue(payload, context);
    let editable;
    try {
      editable = await canEdit(found.issueId);
    } catch (e) {
      editable = false;
    }
    if (!editable) throw new ValidationError(`You do not have permission to edit ${found.key}, so ${refusal}.`);
    return found;
  }

  async function wrap(fn) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ValidationError) return { ok: false, error: e.message };
      console.error('Sealed Alpha action error', e);
      return { ok: false, error: 'Sealed Alpha hit an unexpected error. Nothing was changed if this was a write.' };
    }
  }

  /**
   * Keep a receipt of a readiness check, and comment on the work item if the caller could have
   * commented there themselves. Neither can change or fail the answer; failures are logged.
   */
  async function recordCheck(issue, check) {
    let recorded = false;
    let commented = false;
    try {
      const entry = await service.recordAgentCheck(issue, check);
      recorded = true;
      if (postComment && canComment && await canComment(issue.id)) {
        await postComment(issue.id, checkCommentText(entry));
        commented = true;
      }
    } catch (e) {
      console.error('Sealed Alpha: agent check receipt incomplete', e && e.message);
    }
    return { recorded, commented };
  }

  return {
    /** GET: the verdict, explained. */
    getVerdict: (payload, context) => wrap(async () => {
      const { key, issueId } = await visibleIssue(payload, context);
      const state = await service.load(issueId);
      if (empty(state)) {
        return { ok: true, issueKey: key, howManyTries: 0, verdict: null, answer: 'No trials logged. How many tries did it take?' };
      }
      return { ok: true, ...summarize(key, state, await service.policy()) };
    }),

    /**
     * Would the workflow gate let this go live right now? Same rule as the validator. Changes
     * nothing about the strategy, but leaves a receipt that the check was made.
     */
    checkStrategyReady: (payload, context) => wrap(async () => {
      const { caller, key, issueId } = await visibleIssue(payload, context);
      const state = await service.load(issueId);
      const pol = await service.policy();
      const gate = gateDecision(empty(state) ? null : state, pol);
      const summary = empty(state) ? { howManyTries: 0 } : summarize(key, state, pol);
      const message = gate.allowed
        ? (gate.overridden
          ? `Ready only by override: the verdict is ${gate.verdict}, but ${summary.override.approvers > 1 ? `${summary.override.approvers} independent approvers` : 'an independent approver'} recorded an override.`
          : 'Ready: the verdict is PASS. The workflow gate will allow the move to Done.')
        : (empty(state) ? `Not ready: no strategy record on ${key}. Log every trial and a candidate first.` : `Not ready. ${gate.message}`);
      const receipt = empty(state) ? { recorded: false, commented: false } : await recordCheck({ id: issueId, key }, {
        by: caller, label: agentLabelOf(payload), ready: gate.allowed, verdict: summary.verdict,
        tries: summary.howManyTries, confidencePct: summary.confidenceItBeatsLuckPct,
      });
      return {
        ok: true,
        receipt,
        issueKey: key,
        ready: !!gate.allowed,
        overridden: !!gate.overridden,
        verdict: gate.verdict ?? null,
        message,
        howManyTries: summary.howManyTries,
        confidenceItBeatsLuckPct: summary.confidenceItBeatsLuckPct ?? null,
        luckThreshold: summary.luckThreshold ?? null,
        note: 'Do not propose going live unless ready is true. Sealed Alpha never approves; only the workflow gate or an independent human override can.',
      };
    }),

    /**
     * CREATE: append a whole sweep in one call. `trials` is CSV text (with the header row) or a
     * JSON array of trial objects. Every row is validated first; one bad row imports nothing.
     */
    logTrials: (payload, context) => wrap(async () => {
      const { caller, key, issueId } = await editableIssue(payload, context, 'the trials were not logged');
      const trials = parseTrialBatch((payload || {}).trials);
      const sealBefore = sealStateOf(await service.load(issueId));
      const view = await service.logTrials({ id: issueId, key }, caller, trials);
      const after = await service.load(issueId);
      const warnings = [];
      if (sealBefore === 'valid' && sealStateOf(after) !== 'valid') {
        warnings.push('These trials were logged after the seal, so the verdict is now VOID until the candidate is resealed.');
      }
      return {
        ok: true,
        issueKey: key,
        logged: trials.length,
        firstTrialNumber: view.trials.count - trials.length + 1,
        howManyTries: view.trials.count,
        ledgerHead: view.trials.chainHead,
        verdict: view.verdict ? view.verdict.verdict : null,
        warnings,
        note: 'Logged permanently, in order. The ledger is append-only: trials cannot be deleted. Log failures too.',
      };
    }),

    /** CREATE: append one trial to the issue's hash-chained ledger. Never deletes. */
    logTrial: (payload, context) => wrap(async () => {
      const { caller, key, issueId } = await editableIssue(payload, context, 'the trial was not logged');
      const before = await service.load(issueId);
      const sealBefore = sealStateOf(before);
      const view = await service.logTrial({ id: issueId, key }, caller, payload || {});
      const after = await service.load(issueId);
      const warnings = [];
      if (sealBefore === 'valid' && sealStateOf(after) !== 'valid') {
        warnings.push('This trial was logged after the seal, so the verdict is now VOID until the candidate is resealed.');
      }
      return {
        ok: true,
        issueKey: key,
        logged: true,
        trialNumber: view.trials.count,
        howManyTries: view.trials.count,
        ledgerHead: view.trials.chainHead,
        verdict: view.verdict ? view.verdict.verdict : null,
        warnings,
        note: 'Logged permanently. The ledger is append-only: trials cannot be deleted. Log failures too.',
      };
    }),
  };
}
