// Append-only, hash-chained trial ledger, seal hashing, and override validation.
// Pure: no storage or I/O. The Forge layer persists the returned state objects.

import { createHash } from 'node:crypto';
import { welfordInit, welfordAdd, welfordSampleSd } from './stats.js';

export const RECENT_LIMIT = 100;

/** Deterministic JSON: object keys sorted recursively, no whitespace. */
export function canonicalJSON(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new TypeError('canonicalJSON: non-finite number');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalJSON).join(',') + ']';
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJSON(value[k])).join(',') + '}';
}

export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Hash used for each ledger link: sha256(prevHash + canonicalJSON(entry)). */
export function chainHash(prevHash, entry) {
  return sha256Hex(prevHash + canonicalJSON(entry));
}

export const GENESIS = '0'.repeat(64);

/**
 * Fresh ledger state for one issue's trials.
 * baseHash / baseCount is the checkpoint for dropped history: the chain hash and index of the
 * newest entry that has been truncated out of `recent`. Initially the chain starts at GENESIS.
 */
export function ledgerInit() {
  return { count: 0, ...welfordInit(), best: null, recent: [], chainHead: GENESIS, baseHash: GENESIS, baseCount: 0 };
}

/**
 * Append one trial. Returns a new state; never removes anything.
 * trial: { params, dataWindow, sharpeAnn, observations, tradeCount, costsIncluded, loggedAt }
 * The stored entry includes its index so reordering or deletion breaks verification.
 */
export function appendTrial(state, trial) {
  if (!Number.isFinite(trial.sharpeAnn)) throw new TypeError('trial.sharpeAnn must be a finite number');
  const index = state.count + 1;
  const entry = { index, ...trial };
  const chainHead = chainHash(state.chainHead, entry);
  const w = welfordAdd({ n: state.count, mean: state.mean, m2: state.m2 }, trial.sharpeAnn);
  const best = state.best === null || trial.sharpeAnn > state.best ? trial.sharpeAnn : state.best;
  const combined = [...state.recent, { ...entry, hash: chainHead }];
  const dropped = combined.length > RECENT_LIMIT ? combined.slice(0, combined.length - RECENT_LIMIT) : [];
  const recent = combined.slice(-RECENT_LIMIT);
  // Checkpoint moves forward to the newest dropped entry, so the stored segment still links to it.
  const last = dropped.length > 0 ? dropped[dropped.length - 1] : null;
  return {
    count: index, mean: w.mean, m2: w.m2, best, recent, chainHead,
    baseHash: last ? last.hash : state.baseHash,
    baseCount: last ? last.index : state.baseCount,
  };
}

/** Sample SD of logged trial Sharpes, or null when fewer than 2 trials. */
export function trialSharpeSd(state) {
  return welfordSampleSd({ n: state.count, mean: state.mean, m2: state.m2 });
}

/**
 * Verify a contiguous run of entries (oldest first) against the chain.
 * With no checkpoint, `entries` must be the full ledger from GENESIS.
 * With a checkpoint { baseHash, baseCount } (from ledgerInit / appendTrial), `entries` may be the
 * stored recent segment: it is proven to link to the checkpoint and to the head. Dropped history
 * before the checkpoint cannot be re-verified from storage alone; it is anchored by the Jira seal comments.
 */
export function verifyChain(entries, expectedHead, checkpoint = { baseHash: GENESIS, baseCount: 0 }) {
  let prev = checkpoint.baseHash;
  for (let i = 0; i < entries.length; i++) {
    const { hash, ...body } = entries[i];
    const expectedIndex = checkpoint.baseCount + i + 1;
    if (body.index !== expectedIndex) return { ok: false, brokenAt: expectedIndex, reason: 'index gap or reordering' };
    prev = chainHash(prev, body);
    if (hash !== prev) return { ok: false, brokenAt: expectedIndex, reason: 'entry altered' };
  }
  if (prev !== expectedHead) return { ok: false, brokenAt: checkpoint.baseCount + entries.length, reason: 'head does not match' };
  return { ok: true, count: entries.length, lastIndex: checkpoint.baseCount + entries.length };
}

/**
 * Seal hash over the fields that must not change after sealing.
 * Any edit to these fields changes the hash, which the verdict engine reports as VOID.
 */
export function sealHash(candidate) {
  return sha256Hex(canonicalJSON(sealedFields(candidate)));
}

/**
 * The sealed subset of a candidate. The in-sample window joined later (F8), so it is included only
 * when present: records sealed before it existed keep their hash.
 */
export function sealedFields(candidate) {
  const sealed = {
    name: candidate.name,
    hypothesis: candidate.hypothesis,
    params: candidate.params,
    successBar: candidate.successBar,
    holdoutWindow: candidate.holdoutWindow,
    maxLoss: candidate.maxLoss,
    killSwitchOwner: candidate.killSwitchOwner,
  };
  if (candidate.inSampleWindow) sealed.inSampleWindow = candidate.inSampleWindow;
  return sealed;
}

/**
 * Validate an override request. An override is accepted only when a different person
 * than the author approves it and a non-empty reason is given.
 */
export function validateOverride({ author, approver, reason }) {
  if (!approver) return { ok: false, error: 'approver is required' };
  if (approver === author) return { ok: false, error: 'approver must be independent of the author' };
  if (!reason || !String(reason).trim()) return { ok: false, error: 'a reason is required' };
  return { ok: true };
}
