// Policy admin handlers (jira:adminPage). Forge-free so they are unit-tested; src/admin.js wires them.
// Writes require the caller to be a Jira administrator, checked as the caller. Fails closed.

import { ValidationError } from './errors.js';
import {
  POLICY_KEY, DEFAULT_POLICY, normalizePolicy, parsePolicyInput, nextPolicyRecord, policyLine, isDefaultPolicy, POLICY_PRESETS,
} from './policy.js';

/**
 * deps: { store, service, isAdmin(accountId) -> boolean (as the caller), now() -> ISO string }
 */
export function createPolicyAdmin({ store, service, isAdmin, now = () => new Date().toISOString() }) {
  async function snapshot() {
    const stored = await store.get(POLICY_KEY);
    const current = normalizePolicy(stored);
    return {
      policy: current,
      line: policyLine(current),
      isDefault: isDefaultPolicy(current),
      defaults: { ...DEFAULT_POLICY },
      presets: Object.entries(POLICY_PRESETS).map(([id, p]) => ({ id, label: p.label, note: p.note })),
      history: (stored && stored.history ? stored.history : []).slice(-10).reverse(),
    };
  }

  async function requireAdmin(accountId) {
    if (!accountId) throw new ValidationError('Sealed Alpha could not identify you, so the policy was not changed.');
    let ok = false;
    try {
      ok = await isAdmin(accountId);
    } catch (e) {
      ok = false;
    }
    if (!ok) throw new ValidationError('Only Jira administrators can change the Sealed Alpha policy. Nothing was changed.');
  }

  const api = {
    getPolicy: async () => snapshot(),

    /** Apply a named preset through the same checks, history and refresh as a manual change. */
    applyPreset: async (accountId, id) => {
      if (!Object.hasOwn(POLICY_PRESETS, String(id))) throw new ValidationError('Unknown policy preset. Nothing was changed.');
      return api.setPolicy(accountId, POLICY_PRESETS[id].values);
    },

    /** input: { confidencePct, minTrades, minObservations, quorumThreshold? } */
    setPolicy: async (accountId, input) => {
      await requireAdmin(accountId);
      const stored = await store.get(POLICY_KEY);
      const thresholds = parsePolicyInput(input, normalizePolicy(stored));
      await store.set(POLICY_KEY, nextPolicyRecord(stored, thresholds, accountId, now()));
      // Verdicts are computed live everywhere; this only refreshes cached index entries and the
      // JQL property so searches match the new policy. Ledgers, seals and overrides are untouched.
      const refresh = await service.refreshAll();
      return { ...(await snapshot()), refreshed: refresh.refreshed, totalRecords: refresh.total };
    },
  };
  return api;
}
