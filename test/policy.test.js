import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createService, gateDecision, computeVerdict, issueStorageKey, INDEX_KEY } from '../src/service.js';
import { STORIES } from '../src/demo.js';
import {
  POLICY_KEY, DEFAULT_POLICY, POLICY_PRESETS, POLICY_BOUNDS, normalizePolicy, parsePolicyInput, nextPolicyRecord, policyLine,
} from '../src/policy.js';
import { createPolicyAdmin } from '../src/policy-admin.js';
import { buildReceipt } from '../src/receipt.js';
import { checkTransition } from '../src/gate.js';
import { createActions } from '../src/actions.js';
import { evaluateVerdict } from '../src/engine/verdict.js';

function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : undefined; },
    async set(k, v) { m.set(k, JSON.stringify(v)); },
  };
}

function setup({ admin = true } = {}) {
  let t = 0;
  const store = memoryStore();
  const puts = [];
  const now = () => new Date(Date.UTC(2026, 11, 13, 0, 0, t++)).toISOString();
  const service = createService({ store, now, onSaved: async (ref, state, verdict) => { puts.push({ id: ref.id, verdict: verdict && verdict.verdict }); } });
  const policyAdmin = createPolicyAdmin({ store, service, isAdmin: async () => admin, now });
  return { store, service, policyAdmin, puts };
}

const LOOSE = { confidencePct: '10', minTrades: '30', minObservations: '60' };

describe('policy values', () => {
  test('defaults match the spec and the panel line', () => {
    assert.deepEqual({ ...DEFAULT_POLICY }, { confidenceBar: 0.95, minTrades: 30, minObservations: 60, quorumThreshold: 500 });
    assert.equal(policyLine(DEFAULT_POLICY), 'Policy: confidence ≥ 95% · trades ≥ 30 · observations ≥ 60 · 2 approvers to override a FAIL above 500 tries');
    assert.deepEqual(normalizePolicy(undefined), { ...DEFAULT_POLICY });
  });

  test('input validation and bounds', () => {
    assert.deepEqual(parsePolicyInput({ confidencePct: '97.5', minTrades: '50', minObservations: '120' }), { confidenceBar: 0.975, minTrades: 50, minObservations: 120, quorumThreshold: 500 });
    assert.throws(() => parsePolicyInput({ confidencePct: '49', minTrades: 30, minObservations: 60 }), /between 50 and 99.9/);
    assert.throws(() => parsePolicyInput({ confidencePct: '100', minTrades: 30, minObservations: 60 }), /between 50 and 99.9/);
    assert.throws(() => parsePolicyInput({ confidencePct: '95', minTrades: '2.5', minObservations: 60 }), /whole number/);
    assert.throws(() => parsePolicyInput({ confidencePct: '95', minTrades: 30, minObservations: 1 }), /between 2 and 100000/);
    assert.throws(() => parsePolicyInput({ minTrades: 30, minObservations: 60 }), /Confidence bar \(%\) is required/);
  });

  test('history is append-only, records who and the previous values, capped at 50', () => {
    let rec;
    for (let i = 0; i < 55; i++) rec = nextPolicyRecord(rec, { confidenceBar: 0.9, minTrades: 30 + i, minObservations: 60 }, 'acct-admin', `t${i}`);
    assert.equal(rec.history.length, 50);
    assert.equal(rec.history.at(-1).minTrades, 84);
    assert.equal(rec.history.at(-1).previous.minTrades, 83);
    assert.equal(rec.current.updatedBy, 'acct-admin');
  });

  test('the engine uses policy thresholds and words its reasons with them', () => {
    const base = { rawSharpeAnn: 1.9, observations: 756, trialCount: 3, trialSharpeSdAnn: 1, costsIncluded: true, tradeCount: 40, holdoutSharpeAnn: 1.35, sealState: 'valid' };
    assert.equal(evaluateVerdict(base).verdict, 'PASS');
    const strict = evaluateVerdict({ ...base, policy: { confidenceBar: 0.975, minTrades: 50, minObservations: 60 } });
    assert.equal(strict.verdict, 'FAIL');
    assert.match(strict.reasons.join(' '), /Only 40 trades; at least 50 are needed/);
    assert.match(strict.reasons.join(' '), /below the 97.5% bar/);
  });
});

describe('policy presets', () => {
  test('each preset applies its values, saves and is recorded in the history', async () => {
    const { service, policyAdmin } = setup();
    const expected = {
      propFirm: { confidenceBar: 0.9, minTrades: 30, minObservations: 60 },
      bankModelRisk: { confidenceBar: 0.95, minTrades: 30, minObservations: 60 },
      research: { confidenceBar: 0.5, minTrades: 1, minObservations: 2 },
    };
    assert.deepEqual(Object.keys(POLICY_PRESETS), Object.keys(expected));
    let changes = 0;
    for (const [id, want] of Object.entries(expected)) {
      const r = await policyAdmin.applyPreset('acct-admin', id);
      const got = await service.policy();
      for (const k of Object.keys(want)) assert.equal(got[k], want[k], `${id}.${k}`);
      assert.equal(r.history.length, ++changes);
      assert.equal(r.history[0].by, 'acct-admin');
    }
  });

  test('research uses the lowest values the bounds allow', () => {
    for (const [k, [min]] of Object.entries(POLICY_BOUNDS)) {
      if (k in POLICY_PRESETS.research.values) assert.equal(POLICY_PRESETS.research.values[k], min);
    }
  });

  test('even the research preset never passes an unsealed candidate or a missing holdout', () => {
    const policy = { confidenceBar: 0.5, minTrades: 1, minObservations: 2 };
    const base = { rawSharpeAnn: 1.9, observations: 756, trialCount: 1, trialSharpeSdAnn: null, costsIncluded: true, tradeCount: 40, policy };
    assert.equal(evaluateVerdict({ ...base, holdoutSharpeAnn: 1, sealState: 'missing' }).verdict, 'INCONCLUSIVE');
    assert.equal(evaluateVerdict({ ...base, holdoutSharpeAnn: null, sealState: 'valid' }).verdict, 'INCONCLUSIVE');
  });

  test('non-admins and unknown presets are refused', async () => {
    const { policyAdmin, store } = setup({ admin: false });
    await assert.rejects(policyAdmin.applyPreset('acct-x', 'propFirm'), /Only Jira administrators/);
    await assert.rejects(setup().policyAdmin.applyPreset('acct-admin', 'toString'), /Unknown policy preset/);
    assert.equal(await store.get(POLICY_KEY), undefined);
  });
});

describe('policy admin', () => {
  test('non-admins cannot change the policy; a failing admin check also refuses', async () => {
    const { policyAdmin, store } = setup({ admin: false });
    await assert.rejects(policyAdmin.setPolicy('acct-x', LOOSE), /Only Jira administrators/);
    const throwing = createPolicyAdmin({ store, service: { refreshAll: async () => ({}) }, isAdmin: async () => { throw new Error('403'); } });
    await assert.rejects(throwing.setPolicy('acct-x', LOOSE), /Only Jira administrators/);
    await assert.rejects(policyAdmin.setPolicy(null, LOOSE), /could not identify you/);
    assert.equal(await store.get(POLICY_KEY), undefined);
  });

  test('a change recomputes verdicts live without touching ledgers, seals or overrides', async () => {
    const { store, service, policyAdmin, puts } = setup();
    await service.loadDemo({ id: '1', key: 'SAG-1' }, 'v', STORIES.A);
    const before = await store.get(issueStorageKey('1'));
    assert.equal(computeVerdict(before).verdict, 'FAIL');

    const r = await policyAdmin.setPolicy('acct-admin', { ...LOOSE, confidencePct: '50' });
    assert.equal(r.line, 'Policy: confidence ≥ 50% · trades ≥ 30 · observations ≥ 60 · 2 approvers to override a FAIL above 500 tries');
    assert.equal(r.refreshed, 1);
    const after = await store.get(issueStorageKey('1'));
    assert.equal(after.trials.chainHead, before.trials.chainHead);
    assert.deepEqual(after.overrideLog, before.overrideLog);

    // Story A is unsealed, so it can never PASS: confidence 18% still fails a 50% bar.
    const view = await service.getView('1', 'v');
    assert.equal(view.verdict.verdict, 'FAIL');
    assert.match(view.verdict.reasons[0], /below the 50% bar/);
    assert.deepEqual({ confidenceBar: view.policy.confidenceBar, minTrades: view.policy.minTrades }, { confidenceBar: 0.5, minTrades: 30 });
    assert.equal(puts.at(-1).id, '1');
    assert.equal((await store.get(INDEX_KEY))['1'].verdict, 'FAIL');
  });

  test('stricter trades bar turns story B from PASS to FAIL in panel, gate, actions and receipt', async () => {
    const { store, service, policyAdmin } = setup();
    await service.loadDemo({ id: '2', key: 'SAG-2' }, 'v', STORIES.B);
    assert.equal((await service.getView('2', 'v')).verdict.verdict, 'PASS');
    await policyAdmin.setPolicy('acct-admin', { confidencePct: '95', minTrades: '500', minObservations: '60' });

    assert.equal((await service.getView('2', 'v')).verdict.verdict, 'FAIL');
    const pol = await service.policy();
    const state = await store.get(issueStorageKey('2'));
    assert.equal(gateDecision(state, pol).allowed, false);
    const gate = await checkTransition({ issue: { id: '2' } }, { loadState: async () => state, loadPolicy: async () => pol });
    assert.equal(gate.result, false);
    assert.match(gate.errorMessage, /at least 500 are needed/);

    const actions = createActions({ service, resolveIssue: async () => ({ id: '2', key: 'SAG-2' }), canEdit: async () => true });
    const ready = await actions.checkStrategyReady({ issueKey: 'SAG-2' }, { principal: { accountId: 'a' } });
    assert.equal(ready.ready, false);
    const verdict = await actions.getVerdict({ issueKey: 'SAG-2' }, { principal: { accountId: 'a' } });
    assert.equal(verdict.policy, 'Policy: confidence ≥ 95% · trades ≥ 500 · observations ≥ 60 · 2 approvers to override a FAIL above 500 tries');

    const receipt = buildReceipt({ issueKey: 'SAG-2', state, policy: pol, generatedAt: 'now' });
    assert.match(receipt, /Policy used: confidence ≥ 95% · trades ≥ 500 · observations ≥ 60 · 2 approvers to override a FAIL above 500 tries \(set 2026-12-13T/);
    assert.match(receipt, /\*\*FAIL\*\*/);
  });

  test('restoring defaults brings story B back to PASS; history keeps both changes', async () => {
    const { service, policyAdmin } = setup();
    await service.loadDemo({ id: '2', key: 'SAG-2' }, 'v', STORIES.B);
    await policyAdmin.setPolicy('acct-admin', { confidencePct: '99', minTrades: '30', minObservations: '60' });
    assert.equal((await service.getView('2', 'v')).verdict.verdict, 'FAIL');
    const r = await policyAdmin.setPolicy('acct-admin', { confidencePct: '95', minTrades: '30', minObservations: '60' });
    assert.equal(r.isDefault, true);
    assert.equal(r.history.length, 2);
    assert.equal(r.history[0].previous.confidenceBar, 0.99);
    assert.equal((await service.getView('2', 'v')).verdict.verdict, 'PASS');
  });

  test('getPolicy on a fresh install shows defaults and no history', async () => {
    const { policyAdmin } = setup();
    const r = await policyAdmin.getPolicy();
    assert.equal(r.isDefault, true);
    assert.deepEqual(r.history, []);
  });
});
