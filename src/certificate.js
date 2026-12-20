// Audit certificate: one page of the same facts as the audit receipt, for printing or filing.
// buildCertificate returns plain data (the panel renders it); certificateHtml turns that data into
// a standalone HTML document with no scripts and no external assets. Both are pure.

import { computeVerdict, sealStateOf, sealedChanges, overrideStatus, overrideEntryStatus, auditChains } from './service.js';
import { DEFAULT_POLICY, policyLine } from './policy.js';
import { who, SEAL_TEXT } from './receipt.js';
import { APP_VERSION, ENGINE_ID } from './version.js';

export const CERTIFICATE_FOOTER = 'Evidence, not compliance. Only logged trials are counted. Not investment advice.';

const fx = (x) => (x === null || x === undefined || Number.isNaN(x) ? 'None' : Number(x).toFixed(2));
const pct = (x) => (x === null || x === undefined || Number.isNaN(x) ? 'None' : `${Math.round(x * 100)}%`);

/** Same inputs as buildReceipt. rows: [{ label, value, code? }]. */
export function buildCertificate({ issueKey, state, policy = DEFAULT_POLICY, generatedAt }) {
  const v = computeVerdict(state, policy);
  const sealState = sealStateOf(state);
  const audit = auditChains(state);
  const override = overrideStatus(state, policy);
  const voided = !!v && v.verdict === 'VOID';
  const barPct = `${Math.round(policy.confidenceBar * 1000) / 10}%`;

  const rows = [
    { label: 'Tries logged', value: String(state.trials.count) },
    { label: 'Raw Sharpe', value: v ? fx(v.rawSharpeAnn) : 'None' },
    { label: 'Luck threshold', value: !v || voided ? 'None' : fx(v.threshold) },
    { label: 'Confidence it beats luck', value: v && !voided ? `${pct(v.confidence)} (needs ${barPct})` : 'None' },
    { label: 'Holdout Sharpe', value: state.holdout ? `${fx(state.holdout.sharpeAnn)}, entered ${state.holdout.enteredAt}` : 'Not entered' },
    { label: 'Author', value: who(state.author) },
    { label: 'Seal', value: SEAL_TEXT[sealState] },
  ];
  if (v && v.effectiveTrials !== v.trialCount) {
    rows.splice(1, 0, { label: 'Effective tries used', value: `${v.effectiveTrials} (${state.candidate.effectiveTrialsReason})` });
  }
  if (state.seal) {
    rows.push({ label: 'Seal hash (SHA-256)', value: state.seal.hash, code: true });
    rows.push({ label: 'Sealed at', value: state.seal.sealedAt });
  }
  if (sealState === 'mismatch') {
    for (const c of sealedChanges(state.seal, state.candidate)) {
      rows.push({ label: `Changed after sealing: ${c.label}`, value: `was "${c.was}", now "${c.now}"` });
    }
  }
  rows.push({ label: 'Ledger chain head', value: state.trials.chainHead, code: true });
  rows.push({
    label: 'Stored hash chains',
    value: audit.ok ? 'Verified' : `BROKEN: ${!audit.trials.ok ? `trial #${audit.trials.brokenAt}` : `override #${audit.overrides.brokenAt}`}`,
  });
  rows.push({ label: 'Policy', value: policyLine(policy).replace(/^Policy: /, '') });

  return {
    issueKey: String(issueKey),
    candidate: state.candidate ? state.candidate.name : 'No candidate recorded',
    demo: state.demo === true,
    verdict: v ? v.verdict : 'NO VERDICT',
    reason: v ? v.reasons[0] : 'No candidate recorded, so there is no verdict yet.',
    overridden: override.met,
    overrideSummary: override.line ? `${override.line}. The gate stays closed until then.`
      : override.met ? `Approvers: ${override.approvals.map((o) => who(o.by)).join(' and ')} (${override.required} needed).` : null,
    rows,
    overrides: state.overrideLog.map((o) => ({
      status: overrideEntryStatus(override, o),
      verdict: o.verdict,
      by: who(o.by),
      at: o.at,
      reason: o.reason,
      hash: o.hash,
    })),
    generatedAt,
    generatedBy: `Sealed Alpha ${APP_VERSION}. Verdict engine: ${ENGINE_ID}.`,
    footer: CERTIFICATE_FOOTER,
  };
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/** Standalone HTML for a certificate. Every value is escaped: names and reasons are user text. */
export function certificateHtml(cert) {
  const e = escapeHtml;
  const cell = (r) => (r.code ? `<code>${e(r.value)}</code>` : e(r.value));
  const bad = cert.verdict !== 'PASS';
  const overrides = cert.overrides.length
    ? cert.overrides.map((o) => `<div class="override"><p><strong>${e(o.status)}</strong>: verdict was ${e(o.verdict)}, approved by ${e(o.by)} on ${e(o.at)}.</p><p>Reason: ${e(o.reason)}</p><p><code>${e(o.hash)}</code></p></div>`).join('\n')
    : '<p>None.</p>';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Sealed Alpha certificate ${e(cert.issueKey)}</title>
<style>
@page { size: A4; margin: 16mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0 auto; padding: 24px; max-width: 760px; background: #fff; color: #16191d; font: 13px/1.5 system-ui, "Segoe UI", Arial, sans-serif; }
h1 { font-size: 22px; line-height: 1.2; margin: 0 0 2px; overflow-wrap: anywhere; }
h2 { font-size: 15px; margin: 20px 0 6px; }
p { margin: 0 0 6px; overflow-wrap: anywhere; }
.banner { margin: 16px 0; padding: 14px 18px; border-radius: 6px; color: #fff; background: ${bad ? '#a3261b' : '#1d6b3c'}; }
.banner strong { display: block; font-size: 28px; line-height: 1.2; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; vertical-align: top; padding: 6px 12px 6px 0; border-bottom: 1px solid #d5d9de; overflow-wrap: anywhere; }
th { width: 34%; font-weight: 600; }
code { font: 11.5px/1.5 ui-monospace, Consolas, monospace; overflow-wrap: anywhere; }
.override { border: 2px solid #a3261b; border-radius: 6px; padding: 10px 14px; margin-bottom: 8px; break-inside: avoid; }
footer { margin-top: 20px; color: #4d5661; }
@media print { body { padding: 0; max-width: none; } }
</style>
</head>
<body>
<h1>${e(cert.candidate)}</h1>
<p>Sealed Alpha certificate for ${e(cert.issueKey)}${cert.demo ? ' (demo data)' : ''}</p>
<div class="banner"><strong>${e(cert.verdict)}${cert.overridden ? ', OVERRIDDEN' : ''}</strong>${e(cert.reason)}</div>
<table>
${cert.rows.map((r) => `<tr><th scope="row">${e(r.label)}</th><td>${cell(r)}</td></tr>`).join('\n')}
</table>
<h2>Overrides</h2>
${cert.overrideSummary ? `<p>${e(cert.overrideSummary)}</p>\n` : ''}${overrides}
<footer><p>Generated ${e(cert.generatedAt)} by ${e(cert.generatedBy)}</p><p>${e(cert.footer)}</p></footer>
</body>
</html>
`;
}
