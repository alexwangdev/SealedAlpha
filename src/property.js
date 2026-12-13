// Verdict as a Jira issue property, indexed for JQL by the jira:entityProperty module:
//   sealedAlphaVerdict = FAIL ORDER BY sealedAlphaTries DESC
// Pure value builder plus a writer that never throws (a failed write must not fail the save).

export const ISSUE_PROPERTY_KEY = 'sealed-alpha';

/**
 * { verdict, tries, confidence? }. verdict is PASS | FAIL | INCONCLUSIVE | VOID, or NONE when no
 * candidate is recorded. confidence is "confidence it beats luck" as a whole percent (0–100),
 * rounded exactly like the panel; it is omitted when undefined (VOID, no candidate).
 */
export function verdictProperty(state, verdict) {
  const value = { verdict: verdict ? verdict.verdict : 'NONE', tries: state.trials.count };
  if (verdict && Number.isFinite(verdict.confidence)) value.confidence = Math.round(verdict.confidence * 100);
  return value;
}

/**
 * Returns onSaved(issueRef, state, verdict) for createService. `put(issueId, value)` performs the
 * Jira call and returns a response-like { ok, status }. Failures are logged and swallowed.
 */
export function propertyWriter(put, log = console) {
  return async (ref, state, verdict) => {
    try {
      const res = await put(ref.id, verdictProperty(state, verdict));
      if (!res || !res.ok) log.error('Sealed Alpha: issue property write failed', res && res.status);
    } catch (e) {
      log.error('Sealed Alpha: issue property write error', e && e.message);
    }
  };
}
