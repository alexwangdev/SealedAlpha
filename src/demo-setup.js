// One-click demo for the register page: create three work items in a project and load stories
// A, B and C on them; and clear every demo record. Forge-free so it is unit-tested; src/register.js
// wires it to Jira. Work items are created as the user, so Jira's own permissions decide.

import { ValidationError } from './errors.js';
import { STORIES } from './demo.js';

export const DEMO_ITEMS = [
  { story: 'A', summary: "Sealed Alpha demo A: the agent's winner (200 tries)" },
  { story: 'B', summary: 'Sealed Alpha demo B: the honest one (3 tries, sealed)' },
  { story: 'C', summary: 'Sealed Alpha demo C: the goalpost move (seal broken)' },
];

const PREFERRED_TYPES = ['task', 'story', '任务', '故事'];

export function parseProjectKey(raw) {
  const key = String(raw ?? '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,9}$/.test(key)) {
    throw new ValidationError('Enter a Jira project key, for example SAG.');
  }
  return key;
}

/** The issue type to create demo items with: a Task or Story if there is one, else any non-subtask. */
export function pickIssueType(types) {
  const usable = (types || []).filter((t) => t && t.id && !t.subtask);
  if (!usable.length) return null;
  for (const name of PREFERRED_TYPES) {
    const hit = usable.find((t) => String(t.name || '').toLowerCase() === name);
    if (hit) return hit;
  }
  return usable[0];
}

/**
 * deps:
 *   service                          the Sealed Alpha service
 *   jira.issueTypes(projectKey)      -> [{ id, name, subtask }] (as the user)
 *   jira.createIssue(projectKey, typeId, summary) -> { id, key } (as the user)
 *   publishSeal(issue, seal)         posts the seal comment; never throws
 *   isAdmin()                        -> boolean, checked as the caller
 */
export function createDemoSetup({ service, jira, publishSeal, isAdmin }) {
  return {
    async setup(accountId, rawProjectKey) {
      if (!accountId) throw new ValidationError('Sealed Alpha could not identify you. Nothing was created.');
      const projectKey = parseProjectKey(rawProjectKey);
      let types;
      try {
        types = await jira.issueTypes(projectKey);
      } catch (e) {
        throw new ValidationError(`Could not read project ${projectKey}. Check the key and that you can create work items there. Nothing was created.`);
      }
      const type = pickIssueType(types);
      if (!type) throw new ValidationError(`Project ${projectKey} has no issue type demo items can use. Nothing was created.`);

      const created = [];
      for (const item of DEMO_ITEMS) {
        let issue;
        try {
          issue = await jira.createIssue(projectKey, type.id, item.summary);
        } catch (e) {
          const done = created.length ? ` Created so far: ${created.map((c) => c.key).join(', ')}.` : ' Nothing was created.';
          throw new ValidationError(`Jira would not create a ${type.name} in ${projectKey} (it may require more fields than a summary).${done}`);
        }
        const { seal } = await service.loadDemo(issue, accountId, STORIES[item.story]);
        if (seal) await publishSeal(issue, seal);
        created.push({ story: item.story, key: issue.key, id: issue.id });
      }
      return { created, issueType: type.name };
    },

    async clear(accountId) {
      let ok = false;
      try {
        ok = !!accountId && await isAdmin();
      } catch (e) {
        ok = false;
      }
      if (!ok) throw new ValidationError('Only Jira administrators can clear demo records. Nothing was changed.');
      return service.clearDemo();
    },
  };
}
