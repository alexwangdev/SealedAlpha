// Workflow gate: decides whether a Jira transition may proceed. Forge-free so it is unit-tested.
// Fails closed: any error reading the issue or its record blocks the transition.

import { gateDecision } from './service.js';

const PREFIX = 'Sealed Alpha';

/**
 * @param {object} args              validator invocation args from Jira ({ issue: { id?, key? }, ... })
 * @param {object} deps
 * @param {(key: string) => Promise<string>} deps.resolveIssueId   key -> numeric id (Jira REST)
 * @param {(issueId: string) => Promise<object|undefined>} deps.loadState  raw stored record
 * @param {() => Promise<object>} [deps.loadPolicy]  current policy thresholds (defaults if absent)
 * @returns {Promise<{ result: boolean, errorMessage?: string }>}
 */
export async function checkTransition(args, { resolveIssueId, loadState, loadPolicy }) {
  try {
    const issue = args && args.issue;
    if (!issue || (!issue.id && !issue.key)) {
      return block('could not identify the work item, so the transition is blocked.');
    }
    const issueId = issue.id ? String(issue.id) : await resolveIssueId(issue.key);
    if (!issueId) return block('could not identify the work item, so the transition is blocked.');

    const state = await loadState(issueId);
    if (!state) {
      return block('no strategy record on this work item. Log trials and a candidate before going live.');
    }
    const policy = loadPolicy ? await loadPolicy() : undefined;
    const decision = gateDecision(state, policy);
    if (decision.allowed) return { result: true };
    return { result: false, errorMessage: decision.message };
  } catch (e) {
    return block('could not read the strategy record, so the transition is blocked (fail closed).');
  }
}

function block(text) {
  return { result: false, errorMessage: `${PREFIX}: ${text}` };
}
