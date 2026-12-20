import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createService, gateDecision, issueStorageKey, registerRow, auditChains } from '../src/service.js';
import { createPolicyAdmin } from '../src/policy-admin.js';
import { normalizePolicy, parsePolicyInput } from '../src/policy.js';
import { checkTransition } from '../src/gate.js';
import { summarize } from '../src/actions.js';
import { buildReceipt } from '../src/receipt.js';
import { buildCertificate, certificateHtml } from '../src/certificate.js';
import { STORIES, DEMO_AUTHOR } from '../src/demo.js';

const ISSUE = { id: '1', key: 'SAG-1' };
const PENDING = 'Override 1/2 — needs one more independent approver';

// Story A is a FAIL after 200 tries, so a threshold of 199 puts it above and 200 does not.
async function setup(quorumThreshold = 199) {
  const m = new Map();
  const store = {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : undefined; },
    async set(k, v) { m.set(k, JSON.stringify(v)); },
  };
  let t = 0;
  const now = () => new Date(Date.UTC(2026, 11, 13, 0, 0, t++)).toISOString();
  const svc = createService({ store, now });
  const admin = createPolicyAdmin({ store, service: svc, isAdmin: async () => true, now });
  const setQuorum = (n) => admin.setPolicy('acct-admin', { confidencePct: 95, minTrades: 30, minObservations: 60, quorumThreshold: n });
  await setQuorum(quorumThreshold);
  await svc.loadDemo(ISSUE, 'viewer', STORIES.A);
  const state = () => store.get(issueStorageKey('1'));
  const gate = async () => checkTransition({ issue: { id: '1' } }, { loadState: state, loadPolicy: () => svc.policy() });
  return { svc, admin, setQuorum, state, gate };
}

describe('dual-quorum override', () => {
  test('one approval leaves the gate closed everywhere; the second opens it', async () => {
    const { svc, state, gate } = await setup();
    assert.match((await gate()).errorMessage, /an override needs 2 independent approvers/);

    const one = await svc.recordOverride(ISSUE, 'acct-bob', { reason: 'paper trade' });
    assert.equal(one.overrideActive, false);
    assert.equal(one.overrideLine, PENDING);
    assert.equal(one.canOverride, false); // Bob has had their say
    assert.equal((await svc.getView(ISSUE, 'acct-carol')).canOverride, true);
    assert.equal((await gate()).result, false);
    assert.ok((await gate()).errorMessage.includes(PENDING));
    const pol = await svc.policy();
    let s = await state();
    assert.equal(registerRow(ISSUE, s, pol).overrideActive, false);
    assert.equal(registerRow(ISSUE, s, pol).overridePending, '1/2');
    assert.equal((await svc.index())['1'].overridden, false);
    assert.equal(summarize('SAG-1', s, pol).override.active, false);

    const two = await svc.recordOverride(ISSUE, 'acct-carol', { reason: 'agreed, capped at 1%' });
    assert.equal(two.overrideActive, true);
    assert.equal(two.overrideLine, null);
    assert.equal(two.verdict.verdict, 'FAIL');
    assert.deepEqual(two.overrideLog.map((o) => o.status), ['ACTIVE', 'ACTIVE']);
    assert.deepEqual(await gate(), { result: true });
    s = await state();
    assert.equal((await svc.index())['1'].overridden, true);
    assert.equal(auditChains(s).overrides.ok, true);
  });

  test('the author is refused, and would not count even if an entry existed', async () => {
    const { svc, state } = await setup();
    await assert.rejects(svc.recordOverride(ISSUE, DEMO_AUTHOR, { reason: 'trust me' }), /independent of the author/);
    await svc.recordOverride(ISSUE, 'acct-bob', { reason: 'r' });
    await assert.rejects(svc.recordOverride(ISSUE, DEMO_AUTHOR, { reason: 'trust me' }), /independent of the author/);
    const s = await state();
    s.overrideLog.push({ ...s.override, by: s.author, hash: 'x' });
    assert.equal(gateDecision(s, await svc.policy()).allowed, false);
  });

  test('the same approver twice is refused and does not count', async () => {
    const { svc, state, gate } = await setup();
    await svc.recordOverride(ISSUE, 'acct-bob', { reason: 'first' });
    await assert.rejects(svc.recordOverride(ISSUE, 'acct-bob', { reason: 'second' }), /already approved this record/);
    const s = await state();
    assert.equal(s.overrideLog.length, 1);
    s.overrideLog.push({ ...s.override, hash: 'x' });
    assert.equal(gateDecision(s, await svc.policy()).allowed, false);
    assert.equal((await gate()).result, false);
  });

  test('at or below the threshold one approver is still enough', async () => {
    const { svc, gate } = await setup(200);
    const v = await svc.recordOverride(ISSUE, 'acct-bob', { reason: 'r' });
    assert.equal(v.overrideRequired, 1);
    assert.equal(v.overrideActive, true);
    assert.deepEqual(await gate(), { result: true });
  });

  test('turning the FAIL into a VOID or INCONCLUSIVE does not lower the bar', async () => {
    const trial = { params: 'p', dataWindow: 'w', sharpeAnn: 0.1, observations: 252, tradeCount: 40, costsIncluded: true };
    const voided = await setup();
    await voided.svc.seal(ISSUE, DEMO_AUTHOR);
    await voided.svc.logTrial(ISSUE, DEMO_AUTHOR, trial);
    const short = await setup();
    await short.svc.saveCandidate(ISSUE, DEMO_AUTHOR, { ...(await short.state()).candidate, observations: 59 });
    for (const [want, { svc, gate }] of [['VOID', voided], ['INCONCLUSIVE', short]]) {
      const v = await svc.recordOverride(ISSUE, 'acct-bob', { reason: 'r' });
      assert.equal(v.verdict.verdict, want);
      assert.equal(v.overrideLine, PENDING);
      assert.equal((await gate()).result, false);
      await svc.recordOverride(ISSUE, 'acct-carol', { reason: 'r' });
      assert.equal((await gate()).result, true);
    }
  });

  test('a new trial makes the first approval stale, so two fresh ones are needed', async () => {
    const { svc, gate } = await setup();
    await svc.recordOverride(ISSUE, 'acct-bob', { reason: 'r' });
    await svc.logTrial(ISSUE, 'acct-x', { params: 'p', dataWindow: 'w', sharpeAnn: 0.1, observations: 252, tradeCount: 40, costsIncluded: true });
    const v = await svc.recordOverride(ISSUE, 'acct-carol', { reason: 'r' });
    assert.deepEqual(v.overrideLog.map((o) => o.status), ['STALE', 'PENDING']);
    assert.equal((await gate()).result, false);
    await svc.recordOverride(ISSUE, 'acct-bob', { reason: 'again, on the new record' });
    assert.equal((await gate()).result, true);
  });

  test('the rule follows the live policy in both directions', async () => {
    const { svc, setQuorum, gate } = await setup(500);
    await svc.recordOverride(ISSUE, 'acct-bob', { reason: 'r' });
    assert.equal((await gate()).result, true);
    await setQuorum(100);
    assert.equal((await gate()).result, false);
    assert.equal((await svc.index())['1'].overridden, false);
    await setQuorum(500);
    assert.equal((await gate()).result, true);
  });

  test('receipt and certificate list every approver and say when one is missing', async () => {
    const { svc, state } = await setup();
    const docs = async () => {
      const args = { issueKey: 'SAG-1', state: await state(), policy: await svc.policy(), generatedAt: 'now' };
      return [buildReceipt(args), certificateHtml(buildCertificate(args))];
    };
    await svc.recordOverride(ISSUE, 'acct-bob', { reason: 'first reason' });
    for (const d of await docs()) {
      assert.ok(d.includes(PENDING));
      assert.match(d, /PENDING/);
      assert.doesNotMatch(d, /ACTIVE|OVERRIDDEN/);
    }
    await svc.recordOverride(ISSUE, 'acct-carol', { reason: 'second reason' });
    for (const d of await docs()) {
      for (const s of ['acct-bob', 'acct-carol', 'first reason', 'second reason', '(2 needed)']) assert.ok(d.includes(s), s);
      assert.doesNotMatch(d, /PENDING/);
    }
  });

  test('policy field: default 500, bounds, stored policies without it, presets keep it', async () => {
    assert.equal(normalizePolicy({ current: { confidenceBar: 0.9, minTrades: 30, minObservations: 60 } }).quorumThreshold, 500);
    const base = { confidencePct: 95, minTrades: 30, minObservations: 60 };
    assert.throws(() => parsePolicyInput({ ...base, quorumThreshold: '' }), /Second-approver threshold is required/);
    assert.throws(() => parsePolicyInput({ ...base, quorumThreshold: -1 }), /between 0 and 100000/);
    const { admin, svc } = await setup(120);
    await admin.applyPreset('acct-admin', 'propFirm');
    assert.equal((await svc.policy()).quorumThreshold, 120);
  });
});
