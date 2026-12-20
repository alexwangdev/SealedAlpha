// Forge entry points for the Rovo agent actions and the MCP tools. Thin wiring over src/actions.js.
// Access checks run AS THE CALLER (asUser), so Jira's own permissions decide what they can see;
// storage reads and writes run as the app.

import { asUser, route } from '@forge/api';
import { forgeService, postComment } from './forge-service.js';
import { createActions } from './actions.js';

const service = forgeService();

/** { id, key } if the caller can see the issue; null if Jira says it does not exist for them. */
async function resolveIssue(key) {
  const res = await asUser().requestJira(route`/rest/api/3/issue/${key}?fields=id`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw new Error(`issue lookup failed: ${res.status}`);
  const json = await res.json();
  return json.id ? { id: String(json.id), key: json.key } : null;
}

async function hasPermission(issueId, permission) {
  const res = await asUser().requestJira(
    route`/rest/api/3/mypermissions?issueId=${issueId}&permissions=${permission}`,
    { headers: { Accept: 'application/json' } },
  );
  if (!res.ok) return false;
  const json = await res.json();
  return !!(json.permissions && json.permissions[permission] && json.permissions[permission].havePermission);
}

const actions = createActions({
  service,
  resolveIssue,
  canEdit: (issueId) => hasPermission(issueId, 'EDIT_ISSUES'),
  canComment: (issueId) => hasPermission(issueId, 'ADD_COMMENTS'),
  postComment,
});

// Log only the shape of the invocation context (never values), to confirm where the caller id lives.
function traced(name, fn) {
  return async (payload, context) => {
    const result = await fn(payload, context);
    console.log(`Sealed Alpha ${name}`, JSON.stringify({
      ok: result.ok,
      contextKeys: Object.keys(context || {}),
      hasPrincipal: !!(context && context.principal && context.principal.accountId),
      hasJiraContext: !!(payload && payload.context && payload.context.jira),
    }));
    return result;
  };
}

export const getVerdict = traced('get-verdict', actions.getVerdict);
export const checkStrategyReady = traced('check-strategy-ready', actions.checkStrategyReady);
export const logTrial = traced('log-trial', actions.logTrial);
export const logTrials = traced('log-trials', actions.logTrials);
