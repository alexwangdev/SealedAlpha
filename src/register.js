// Forge resolver for the jira:globalPage register. The index lists every issue with a record;
// Jira itself (asUser search) decides which of them the viewer may see. Rows are computed live
// from stored records with the same functions the panel uses, so the numbers match exactly.

import ResolverModule from '@forge/resolver';
import { asUser, route } from '@forge/api';
import { ValidationError } from './service.js';
import { forgeService, publishSeal, isJiraAdmin } from './forge-service.js';
import { createDemoSetup } from './demo-setup.js';
import { thresholdExplorer } from './engine/dsr.js';
import { policyLine } from './policy.js';

const Resolver = ResolverModule.default ?? ResolverModule;
const service = forgeService();

export const REGISTER_CAP = 200;
const SEARCH_BATCH = 100;

/** Of the given issue ids, the ones the current user can see, with their keys. Fails closed. */
export async function visibleIssues(ids, search) {
  const out = [];
  for (let i = 0; i < ids.length; i += SEARCH_BATCH) {
    const batch = ids.slice(i, i + SEARCH_BATCH).filter((id) => /^[0-9]+$/.test(id));
    if (!batch.length) continue;
    const issues = await search(batch);
    for (const it of issues) out.push({ id: String(it.id), key: it.key });
  }
  return out;
}

async function searchAsUser(ids) {
  const res = await asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql: `id in (${ids.join(',')})`, fields: ['key'], maxResults: SEARCH_BATCH }),
  });
  if (!res.ok) throw new Error(`issue search failed: ${res.status}`);
  const json = await res.json();
  return json.issues || [];
}

const jira = {
  async issueTypes(projectKey) {
    const res = await asUser().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`issue types: ${res.status}`);
    const json = await res.json();
    return json.issueTypes || json.values || [];
  },
  async createIssue(projectKey, typeId, summary) {
    const res = await asUser().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { project: { key: projectKey }, issuetype: { id: typeId }, summary } }),
    });
    if (!res.ok) {
      console.error('Demo issue create failed', res.status, (await res.text()).slice(0, 300));
      throw new Error(`create: ${res.status}`);
    }
    const json = await res.json();
    return { id: String(json.id), key: json.key };
  },
};

const demo = createDemoSetup({
  service,
  jira,
  publishSeal: (issue, seal) => publishSeal(service, issue, seal, true),
  isAdmin: isJiraAdmin,
});

const resolver = new Resolver();

function writeHandler(fn) {
  return async (req) => {
    try {
      return { ok: true, ...(await fn(req.context && req.context.accountId, req.payload || {})) };
    } catch (e) {
      if (e instanceof ValidationError) return { ok: false, error: e.message };
      console.error('Sealed Alpha register write error', e);
      return { ok: false, error: 'Sealed Alpha hit an unexpected error. Refresh the register to see what changed.' };
    }
  };
}

resolver.define('setupDemo', writeHandler((accountId, p) => demo.setup(accountId, p.projectKey)));
resolver.define('clearDemo', writeHandler((accountId) => demo.clear(accountId)));

resolver.define('getRegister', async () => {
  try {
    const index = await service.index();
    const ids = Object.keys(index);
    const capped = ids.slice(0, REGISTER_CAP);
    const issues = await visibleIssues(capped, searchAsUser);
    const rows = await service.register(issues);
    return {
      ok: true,
      rows,
      policy: policyLine(await service.policy()),
      totalRecords: ids.length,
      capped: ids.length > REGISTER_CAP,
      hidden: capped.length - issues.length,
    };
  } catch (e) {
    console.error('Sealed Alpha register error', e);
    return { ok: false, error: 'Sealed Alpha could not load the register. Nothing is shown rather than an unchecked list.' };
  }
});

resolver.define('explore', async (req) => {
  try {
    const p = req.payload || {};
    return { ok: true, ...thresholdExplorer(p.n, p.sd) };
  } catch (e) {
    if (e instanceof RangeError || e instanceof ValidationError) return { ok: false, error: e.message };
    return { ok: false, error: 'Could not compute the threshold.' };
  }
});

export const handler = resolver.getDefinitions();
