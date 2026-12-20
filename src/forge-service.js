// The service as every Forge entry point uses it: Forge KVS storage, plus the JQL issue property
// written as the app after each save. Not imported by tests (they build the service directly).

import { kvs } from '@forge/kvs';
import { asApp, asUser, route } from '@forge/api';
import { createService, issueRef } from './service.js';
import { ISSUE_PROPERTY_KEY, propertyWriter } from './property.js';

const putProperty = (issueId, value) => asApp().requestJira(
  route`/rest/api/3/issue/${issueId}/properties/${ISSUE_PROPERTY_KEY}`,
  {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  },
);

const deleteProperty = (ref) => asApp().requestJira(
  route`/rest/api/3/issue/${ref.id}/properties/${ISSUE_PROPERTY_KEY}`,
  { method: 'DELETE' },
);

export const store = {
  get: (key) => kvs.get(key),
  set: (key, value) => kvs.set(key, value),
  delete: (key) => kvs.delete(key),
};

export function forgeService() {
  return createService({ store, onSaved: propertyWriter(putProperty), onCleared: deleteProperty });
}

// ---------- shared Jira calls ----------

function sealCommentBody(seal, demo) {
  return {
    body: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: `${demo ? '[Demo] ' : ''}Sealed Alpha seal (SHA-256): ` },
            { type: 'text', text: seal.hash, marks: [{ type: 'code' }] },
          ],
        },
        {
          type: 'paragraph',
          content: [{
            type: 'text',
            text: `Trials logged at seal: ${seal.trialCountAtSeal}. Sealed fields: name, hypothesis, parameters, success bar, holdout window, max loss, kill-switch owner. This comment's timestamp dates the seal.`,
          }],
        },
      ],
    },
  };
}

/** Post the seal hash as a Jira comment; record the result on the issue's seal. Never throws. */
export async function publishSeal(service, issueId, seal, demo) {
  try {
    const res = await asApp().requestJira(route`/rest/api/3/issue/${issueRef(issueId).id}/comment`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(sealCommentBody(seal, demo)),
    });
    if (!res.ok) {
      console.error('Seal comment failed', res.status);
      await service.recordSealComment(issueId, seal.hash, { ok: false, status: res.status });
      return false;
    }
    const json = await res.json();
    await service.recordSealComment(issueId, seal.hash, { ok: true, id: json.id, created: json.created });
    return true;
  } catch (e) {
    console.error('Seal comment error', e);
    await service.recordSealComment(issueId, seal.hash, { ok: false });
    return false;
  }
}

/** Post a one-paragraph plain-text comment as the app. Throws if Jira refuses it. */
export async function postComment(issueId, text) {
  const res = await asApp().requestJira(route`/rest/api/3/issue/${issueId}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } }),
  });
  if (!res.ok) throw new Error(`comment failed: ${res.status}`);
}

/** Whether the calling user is a Jira administrator, asked as that user. */
export async function isJiraAdmin() {
  const res = await asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return false;
  const json = await res.json();
  return !!(json.permissions && json.permissions.ADMINISTER && json.permissions.ADMINISTER.havePermission);
}
