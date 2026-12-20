// Forge resolver for the jira:adminPage policy settings. Thin wiring over src/policy-admin.js.

import ResolverModule from '@forge/resolver';
import { asUser, route } from '@forge/api';
import { ValidationError } from './errors.js';
import { forgeService, store } from './forge-service.js';
import { createPolicyAdmin } from './policy-admin.js';

const Resolver = ResolverModule.default ?? ResolverModule;

/** Jira global ADMINISTER permission, checked as the caller. */
async function isAdmin() {
  const res = await asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return false;
  const json = await res.json();
  return !!(json.permissions && json.permissions.ADMINISTER && json.permissions.ADMINISTER.havePermission);
}

const admin = createPolicyAdmin({ store, service: forgeService(), isAdmin });

function handle(fn) {
  return async (req) => {
    try {
      return { ok: true, ...(await fn(req)) };
    } catch (e) {
      if (e instanceof ValidationError) return { ok: false, error: e.message };
      console.error('Sealed Alpha admin error', e);
      return { ok: false, error: 'Sealed Alpha hit an unexpected error. The policy may not have changed; reload to check.' };
    }
  };
}

const resolver = new Resolver();
resolver.define('getPolicy', handle(async () => admin.getPolicy()));
resolver.define('setPolicy', handle(async (req) => admin.setPolicy(req.context && req.context.accountId, req.payload || {})));
resolver.define('applyPreset', handle(async (req) => admin.applyPreset(req.context && req.context.accountId, (req.payload || {}).preset)));

export const handler = resolver.getDefinitions();
