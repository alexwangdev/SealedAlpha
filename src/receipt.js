// Audit receipt: a plain Markdown record of one strategy's verdict and everything it rests on.
// Pure: built from the stored record with the same functions as the panel, so the numbers match.

import {
  computeVerdict, sealStateOf, sealedChanges, overrideStatus, overrideEntryStatus, auditChains,
} from './service.js';
import { trialSharpeSd } from './engine/ledger.js';
import { DEFAULT_POLICY, policyLine } from './policy.js';
import { APP_VERSION, ENGINE_ID } from './version.js';

export { DEFAULT_POLICY };

const DEMO_PREFIX = 'demo:';
export const SEAL_TEXT = {
  missing: 'NOT SEALED — seal the criteria before the holdout.',
  valid: 'SEALED — criteria fixed before the holdout.',
  mismatch: 'SEAL BROKEN — sealed fields changed after sealing.',
  'trials-after-seal': 'SEAL STALE — trials were logged after sealing.',
};

const pct = (x) => (x === null || x === undefined || Number.isNaN(x) ? '—' : `${Math.round(x * 100)}%`);
const fx = (x, d = 2) => (x === null || x === undefined || Number.isNaN(x) ? '—' : Number(x).toFixed(d));
export const who = (id) => (!id ? '—' : id.startsWith(DEMO_PREFIX) ? 'Overnight sweep agent (demo)' : `Atlassian account ${id}`);
/** Keep user text from breaking the Markdown layout. */
const inline = (s) => String(s ?? '—').replace(/\r?\n/g, ' ').replace(/`/g, "'");

/**
 * @param {object} a
 * @param {string} a.issueKey
 * @param {object} a.state           stored issue record
 * @param {object} [a.policy]        policy the verdict was computed under
 * @param {string} a.generatedAt     ISO time
 */
export function buildReceipt({ issueKey, state, policy = DEFAULT_POLICY, generatedAt }) {
  const v = computeVerdict(state, policy);
  const sealState = sealStateOf(state);
  const t = state.trials;
  const audit = auditChains(state);
  const c = state.candidate;
  const L = [];

  L.push(`# Sealed Alpha audit receipt — ${inline(issueKey)}`);
  L.push('');
  L.push(`Generated ${generatedAt} by Sealed Alpha ${APP_VERSION}. Verdict engine: ${ENGINE_ID}.`);
  L.push(`${policyLine(policy).replace(/^Policy:/, 'Policy used:')}${policy.updatedAt ? ` (set ${policy.updatedAt})` : ' (default)'}.`);
  L.push('');
  L.push('## How many tries did it take?');
  L.push('');
  L.push(`**${t.count} logged ${t.count === 1 ? 'try' : 'tries'}.** Best logged Sharpe ${t.count ? fx(t.best) : '—'}; trial-Sharpe SD ${fx(trialSharpeSd(t))}${t.count < 2 ? ' (fewer than 2 trials: the verdict assumes SD 1.00)' : ''}.`);
  L.push('');
  L.push('## Verdict');
  L.push('');
  if (!v) {
    L.push('No candidate recorded, so there is no verdict yet.');
  } else {
    L.push(`**${v.verdict}**`);
    L.push('');
    L.push(`- Candidate: ${inline(c.name)} (author: ${who(state.author)})`);
    L.push(`- Raw Sharpe ${fx(v.rawSharpeAnn)} vs luck threshold ${v.verdict === 'VOID' ? '— (not computed: seal broken)' : fx(v.threshold)} after ${v.effectiveTrials} ${v.effectiveTrials === 1 ? 'try' : 'tries'} (${v.dispersionLabel}, SD ${fx(v.dispersion)})`);
    if (v.effectiveTrials !== v.trialCount) L.push(`- Effective trials ${v.effectiveTrials} of ${v.trialCount} logged — reason: ${inline(c.effectiveTrialsReason)}`);
    L.push(`- Confidence it beats luck: ${pct(v.confidence)} (needs ≥ ${Math.round(policy.confidenceBar * 1000) / 10}%)`);
    if (v.diagnostics) for (const l of v.diagnostics.lines) L.push(`- ${l}`);
    L.push(`- Observations ${c.observations} · trades ${c.tradeCount} · costs included: ${c.costsIncluded ? 'yes' : 'no'} · skew ${fx(c.skew)} · kurtosis ${fx(c.kurtosis)}`);
    L.push('');
    L.push('Reasons:');
    for (const r of v.reasons) L.push(`- ${inline(r)}`);
  }
  L.push('');
  L.push('## Seal');
  L.push('');
  L.push(SEAL_TEXT[sealState]);
  if (state.seal) {
    const s = state.seal;
    L.push('');
    L.push(`- Seal hash (SHA-256): \`${s.hash}\``);
    if (c) L.push(`- In-sample window ${c.inSampleWindow ? inline(c.inSampleWindow) : '— (not recorded)'} · holdout window ${inline(c.holdoutWindow)}`);
    L.push(`- Sealed ${s.sealedAt} by ${who(s.sealedBy)}, with ${s.trialCountAtSeal} trials logged`);
    if (s.comment) L.push(`- Jira comment: ${s.comment.ok ? `posted${s.comment.id ? ` (comment ${s.comment.id}${s.comment.created ? `, ${s.comment.created}` : ''})` : ''}` : 'could not be posted'}`);
    const changes = sealState === 'mismatch' ? sealedChanges(s, c) : [];
    if (changes.length) {
      L.push('');
      L.push('Fields changed after sealing:');
      for (const ch of changes) L.push(`- ${ch.label}: sealed as \`${inline(ch.was)}\`, now \`${inline(ch.now)}\``);
    }
    if (state.sealHistory && state.sealHistory.length) L.push(`- Earlier seals: ${state.sealHistory.length} (${state.sealHistory.map((h) => `\`${h.hash.slice(0, 12)}…\``).join(', ')})`);
  }
  L.push('');
  L.push('## Holdout');
  L.push('');
  L.push(state.holdout
    ? `Holdout Sharpe ${fx(state.holdout.sharpeAnn)}, entered ${state.holdout.enteredAt} by ${who(state.holdout.enteredBy)} under seal \`${state.holdout.sealHash.slice(0, 16)}…\`.`
    : 'Not entered.');
  L.push('');
  L.push('## Overrides');
  L.push('');
  if (!state.overrideLog.length) {
    L.push('None.');
  } else {
    const status = overrideStatus(state, policy);
    if (status.line) L.push(`**${status.line}.** The gate stays closed until then.`, '');
    else if (status.met) L.push(`Approvers: ${status.approvals.map((o) => who(o.by)).join(' and ')} (${status.required} needed).`, '');
    state.overrideLog.forEach((o) => {
      L.push(`- **${overrideEntryStatus(status, o)}** — verdict was ${o.verdict}; approved by ${who(o.by)} on ${o.at}. Reason: ${inline(o.reason)}. Hash \`${o.hash}\``);
    });
  }
  L.push('');
  L.push('## Ledger');
  L.push('');
  L.push(`- Chain head: \`${t.chainHead}\``);
  L.push(`- Checkpoint: ${t.baseCount ? `after trial #${t.baseCount}, \`${t.baseHash}\`` : 'genesis (every trial is still stored)'}`);
  L.push(`- Stored segment verification: ${audit.trials.ok ? `verified (trials #${t.baseCount + 1}–#${audit.trials.lastIndex} link to the checkpoint and the head)` : `BROKEN at trial #${audit.trials.brokenAt} (${audit.trials.reason})`}`);
  L.push(`- Override chain: ${audit.overrides.ok ? `${audit.overrides.count} entr${audit.overrides.count === 1 ? 'y' : 'ies'} verified` : `BROKEN at entry ${audit.overrides.brokenAt}`}`);
  if (t.baseCount) L.push(`- Trials #1–#${t.baseCount} are no longer stored and can't be re-verified from storage; the seal and override hashes in Jira comments are the external anchors.`);
  L.push('');
  L.push('Only logged trials are counted. Decision support for strategy governance, not investment advice.');
  return L.join('\n');
}
