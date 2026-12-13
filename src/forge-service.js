// The service as every Forge entry point uses it: Forge KVS storage, plus the JQL issue property
// written as the app after each save. Not imported by tests (they build the service directly).

import { kvs } from '@forge/kvs';
import { asApp, route } from '@forge/api';
import { createService } from './service.js';
import { ISSUE_PROPERTY_KEY, propertyWriter } from './property.js';

const putProperty = (issueId, value) => asApp().requestJira(
  route`/rest/api/3/issue/${issueId}/properties/${ISSUE_PROPERTY_KEY}`,
  {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  },
);

export const store = { get: (key) => kvs.get(key), set: (key, value) => kvs.set(key, value) };

export function forgeService() {
  return createService({ store, onSaved: propertyWriter(putProperty) });
}
