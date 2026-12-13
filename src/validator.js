// Forge entry point for the jira:workflowValidator module. Thin wiring over src/gate.js.

import { kvs } from '@forge/kvs';
import { asApp, route } from '@forge/api';
import { checkTransition } from './gate.js';
import { issueStorageKey } from './service.js';
import { POLICY_KEY, normalizePolicy } from './policy.js';

async function resolveIssueId(key) {
  const res = await asApp().requestJira(route`/rest/api/3/issue/${key}?fields=id`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`issue lookup failed: ${res.status}`);
  const json = await res.json();
  return json.id ? String(json.id) : null;
}

export const validate = async (args) => {
  const outcome = await checkTransition(args, {
    resolveIssueId,
    loadState: (issueId) => kvs.get(issueStorageKey(issueId)),
    loadPolicy: async () => normalizePolicy(await kvs.get(POLICY_KEY)),
  });
  if (!outcome.result) console.log('Sealed Alpha gate blocked transition', args && args.issue && args.issue.key);
  return outcome;
};
