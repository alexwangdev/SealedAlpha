import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../src/service.js';
import { createActions, callerOf, issueKeyOf } from '../src/actions.js';
import { STORIES } from '../src/demo.js';

function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : undefined; },
    async set(k, v) { m.set(k, JSON.stringify(v)); },
  };
}

// Issues the caller can see, and which of them they can edit.
const ISSUES = { 'SAG-1': '10001', 'SAG-2': '10002', 'SAG-3': '10003', 'SAG-4': '10004', 'SAG-9': '10009' };
const EDITABLE = new Set(['10001', '10002', '10003', '10004']);

function setup(overrides = {}) {
  let t = 0;
  const service = createService({ store: memoryStore(), now: () => new Date(Date.UTC(2026, 11, 13, 0, 0, t++)).toISOString() });
  const calls = [];
  const actions = createActions({
    service,
    resolveIssue: async (key) => { calls.push(['resolve', key]); return ISSUES[key] ? { id: ISSUES[key], key } : null; },
    canEdit: async (id) => { calls.push(['canEdit', id]); return EDITABLE.has(id); },
    ...overrides,
  });
  return { service, actions, calls };
}

const ME = { principal: { accountId: 'acct-me' } };
const trial = (s, extra = {}) => ({ params: 'lookback=20', dataWindow: '2015-2023', sharpeAnn: s, observations: 252, tradeCount: 120, costsIncluded: true, ...extra });

describe('identity and issue key', () => {
  test('caller comes from the invocation context, never the payload', () => {
    assert.equal(callerOf({ principal: { accountId: 'a' } }), 'a');
    assert.equal(callerOf({ accountId: 'b' }), 'b');
    assert.equal(callerOf({}), null);
    assert.equal(callerOf(undefined), null);
  });

  test('issue key from input or from the Jira context, normalized and validated', () => {
    assert.equal(issueKeyOf({ issueKey: ' sag-1 ' }), 'SAG-1');
    assert.equal(issueKeyOf({ context: { jira: { issueKey: 'SAG-2' } } }), 'SAG-2');
    assert.equal(issueKeyOf({ issueKey: 'SAG-3', context: { jira: { issueKey: 'SAG-2' } } }), 'SAG-3');
    assert.throws(() => issueKeyOf({}), /Which Jira work item/);
    assert.throws(() => issueKeyOf({ issueKey: 'SAG-1/../x' }), /not a Jira work item key/);
    assert.throws(() => issueKeyOf({ issueKey: '../rest' }), /not a Jira work item key/);
  });

  test('no caller identity: refused before any lookup', async () => {
    const { actions, calls } = setup();
    const r = await actions.getVerdict({ issueKey: 'SAG-1' }, {});
    assert.equal(r.ok, false);
    assert.match(r.error, /could not identify who is asking/);
    assert.deepEqual(calls, []);
  });

  test('a payload cannot impersonate someone else', async () => {
    const { actions, service } = setup();
    await actions.logTrial({ issueKey: 'SAG-1', ...trial(0.5), accountId: 'acct-evil', principal: { accountId: 'acct-evil' } }, ME);
    const state = await service.load('10001');
    assert.equal(state.author, 'acct-me');
    assert.equal(state.trials.recent[0].loggedBy, 'acct-me');
  });
});

describe('access checks fail closed', () => {
  test('issue the caller cannot see: refused, nothing read', async () => {
    const { actions } = setup();
    const r = await actions.getVerdict({ issueKey: 'SECRET-1' }, ME);
    assert.equal(r.ok, false);
    assert.match(r.error, /not found, or you do not have permission/);
  });

  test('access lookup throws: refused', async () => {
    const { actions } = setup({ resolveIssue: async () => { throw new Error('network'); } });
    const r = await actions.checkStrategyReady({ issueKey: 'SAG-1' }, ME);
    assert.equal(r.ok, false);
    assert.match(r.error, /could not check access/);
  });

  test('log-trial without edit permission: refused, ledger untouched', async () => {
    const { actions, service } = setup();
    const r = await actions.logTrial({ issueKey: 'SAG-9', ...trial(1.0) }, ME);
    assert.equal(r.ok, false);
    assert.match(r.error, /permission to edit SAG-9/);
    assert.equal((await service.load('10009')).trials.count, 0);
  });

  test('edit check throws: treated as no permission', async () => {
    const { actions, service } = setup({ canEdit: async () => { throw new Error('boom'); } });
    const r = await actions.logTrial({ issueKey: 'SAG-1', ...trial(1.0) }, ME);
    assert.equal(r.ok, false);
    assert.equal((await service.load('10001')).trials.count, 0);
  });

  test('invalid trial input: refused with the validation message', async () => {
    const { actions } = setup();
    const r = await actions.logTrial({ issueKey: 'SAG-1', ...trial('abc') }, ME);
    assert.equal(r.ok, false);
    assert.match(r.error, /Annualized Sharpe must be a number/);
  });

  test('unexpected error: generic message, no internals leaked', async () => {
    const { actions } = setup({ resolveIssue: async () => ({ id: '10001', key: 'SAG-1' }) });
    const broken = createActions({
      service: { load: async () => { throw new Error('kvs exploded: secret detail'); } },
      resolveIssue: async () => ({ id: '10001', key: 'SAG-1' }),
      canEdit: async () => true,
    });
    const r = await broken.getVerdict({ issueKey: 'SAG-1' }, ME);
    assert.equal(r.ok, false);
    assert.doesNotMatch(r.error, /secret detail/);
    void actions;
  });
});

describe('get-verdict', () => {
  test('empty record asks the hero question', async () => {
    const { actions } = setup();
    const r = await actions.getVerdict({ issueKey: 'SAG-1' }, ME);
    assert.equal(r.ok, true);
    assert.equal(r.howManyTries, 0);
    assert.equal(r.answer, 'No trials logged. How many tries did it take?');
  });

  test('Story A: 200 tries, threshold 2.77, 18%, FAIL, not sealed', async () => {
    const { actions, service } = setup();
    await service.loadDemo('10001', 'acct-me', STORIES.A);
    const r = await actions.getVerdict({ issueKey: 'SAG-1' }, ME);
    assert.equal(r.howManyTries, 200);
    assert.equal(r.answer, 'It took 200 logged tries.');
    assert.equal(r.verdict, 'FAIL');
    assert.equal(r.luckThreshold, 2.77);
    assert.equal(r.confidenceItBeatsLuckPct, 18);
    assert.equal(r.needsPct, 95);
    assert.match(r.seal, /^NOT SEALED/);
    assert.ok(r.reasons.length >= 1);
    assert.ok(r.limitation.includes('Only logged trials'));
    // Never phrased as a probability of overfitting.
    assert.doesNotMatch(JSON.stringify(r), /probability of overfitting/i);
  });

  test('works from the Jira context when no issueKey input is given', async () => {
    const { actions, service } = setup();
    await service.loadDemo('10002', 'acct-me', STORIES.B);
    const r = await actions.getVerdict({ context: { jira: { issueKey: 'SAG-2' } } }, ME);
    assert.equal(r.verdict, 'PASS');
    assert.equal(r.confidenceItBeatsLuckPct, 96);
    assert.match(r.seal, /^SEALED/);
  });

  test('Story C: VOID with seal broken', async () => {
    const { actions, service } = setup();
    await service.loadDemo('10003', 'acct-me', STORIES.C);
    const r = await actions.getVerdict({ issueKey: 'SAG-3' }, ME);
    assert.equal(r.verdict, 'VOID');
    assert.match(r.seal, /^SEAL BROKEN/);
  });

  test('get-verdict never writes; a readiness check on an empty record leaves nothing', async () => {
    const writes = [];
    const store = memoryStore();
    const service = createService({ store: { get: store.get, set: async (k, v) => { writes.push(k); return store.set(k, v); } } });
    const actions = createActions({ service, resolveIssue: async () => ({ id: '10001', key: 'SAG-1' }), canEdit: async () => true });
    await actions.getVerdict({ issueKey: 'SAG-1' }, ME);
    await actions.checkStrategyReady({ issueKey: 'SAG-1' }, ME);
    assert.deepEqual(writes, []);
  });
});

describe('check-strategy-ready mirrors the workflow gate', () => {
  test('empty: not ready', async () => {
    const { actions } = setup();
    const r = await actions.checkStrategyReady({ issueKey: 'SAG-1' }, ME);
    assert.equal(r.ready, false);
    assert.match(r.message, /no strategy record/);
  });

  test('Story A: not ready, names verdict and top reason', async () => {
    const { actions, service } = setup();
    await service.loadDemo('10001', 'acct-me', STORIES.A);
    const r = await actions.checkStrategyReady({ issueKey: 'SAG-1' }, ME);
    assert.equal(r.ready, false);
    assert.equal(r.verdict, 'FAIL');
    assert.match(r.message, /Sealed Alpha verdict is FAIL: Not distinguishable from luck/);
    assert.equal(r.howManyTries, 200);
  });

  test('Story B: ready', async () => {
    const { actions, service } = setup();
    await service.loadDemo('10002', 'acct-me', STORIES.B);
    const r = await actions.checkStrategyReady({ issueKey: 'SAG-2' }, ME);
    assert.equal(r.ready, true);
    assert.equal(r.overridden, false);
  });

  test('Story A with an independent override: ready only by override', async () => {
    const { actions, service } = setup();
    await service.loadDemo('10001', 'acct-me', STORIES.A);
    await service.recordOverride('10001', 'acct-approver', { reason: 'paper trade only' });
    const r = await actions.checkStrategyReady({ issueKey: 'SAG-1' }, ME);
    assert.equal(r.ready, true);
    assert.equal(r.overridden, true);
    assert.match(r.message, /Ready only by override/);
  });
});

describe('agent check receipts', () => {
  const entry = (n) => ({ by: 'acct-me', label: null, ready: false, verdict: 'FAIL', tries: n, confidencePct: 18 });

  test('a check is recorded with time, label, verdict, tries and confidence, and leaves the record alone', async () => {
    const { actions, service } = setup();
    await service.loadDemo('10001', 'acct-me', STORIES.A);
    const before = await service.load('10001');
    const r = await actions.checkStrategyReady({ issueKey: 'SAG-1', agentName: ' Claude\nCode ' }, ME);
    assert.deepEqual(r.receipt, { recorded: true, commented: false });
    const [c, ...rest] = await service.agentChecks('10001');
    assert.equal(rest.length, 0);
    assert.match(c.at, /^2026-12-13T/);
    assert.deepEqual({ ...c, at: null }, { at: null, by: 'acct-me', label: 'Claude Code', ready: false, verdict: 'FAIL', tries: 200, confidencePct: 18 });
    assert.deepEqual(await service.load('10001'), before);
  });

  test('keeps the last 20, oldest dropped; the panel gets the last 5, newest first', async () => {
    const { service } = setup();
    for (let i = 1; i <= 23; i++) await service.recordAgentCheck('10001', entry(i));
    const all = await service.agentChecks('10001');
    assert.equal(all.length, 20);
    assert.equal(all[0].tries, 4);
    const view = await service.getView('10001', 'v');
    assert.deepEqual(view.agentChecks.map((c) => c.tries), [23, 22, 21, 20, 19]);
    assert.deepEqual(Object.keys(view.agentChecks[0]).sort(), ['at', 'by', 'confidencePct', 'label', 'ready', 'tries', 'verdict']);
    assert.deepEqual((await service.getView('10002', 'v')).agentChecks, []);
  });

  test('posts one comment, only when the caller may comment', async () => {
    const posted = [];
    let allowed = true;
    const { actions, service } = setup({ canComment: async () => allowed, postComment: async (id, text) => { posted.push([id, text]); } });
    await service.loadDemo('10001', 'acct-me', STORIES.A);
    assert.equal((await actions.checkStrategyReady({ issueKey: 'SAG-1', agentName: 'Claude Code' }, ME)).receipt.commented, true);
    assert.deepEqual(posted, [['10001', 'Sealed Alpha agent check: NOT READY. Verdict FAIL, 200 tries, confidence 18%. Agent: Claude Code (self-reported).']]);
    allowed = false;
    assert.deepEqual((await actions.checkStrategyReady({ issueKey: 'SAG-1' }, ME)).receipt, { recorded: true, commented: false });
    assert.equal(posted.length, 1);
  });

  test('a failing comment or store never changes the answer', async () => {
    const { actions, service } = setup({ canComment: async () => true, postComment: async () => { throw new Error('403'); } });
    await service.loadDemo('10002', 'acct-me', STORIES.B);
    const r = await actions.checkStrategyReady({ issueKey: 'SAG-2' }, ME);
    assert.equal(r.ready, true);
    assert.deepEqual(r.receipt, { recorded: true, commented: false });
    service.recordAgentCheck = async () => { throw new Error('kvs down'); };
    const r2 = await actions.checkStrategyReady({ issueKey: 'SAG-2' }, ME);
    assert.equal(r2.ready, true);
    assert.equal(r2.receipt.recorded, false);
  });

  test('loading another demo clears the earlier checks', async () => {
    const { service } = setup();
    await service.loadDemo('10001', 'acct-me', STORIES.A);
    await service.recordAgentCheck('10001', entry(1));
    await service.loadDemo('10001', 'acct-me', STORIES.B);
    assert.deepEqual(await service.agentChecks('10001'), []);
  });
});

describe('log-trial', () => {
  test('appends, counts, chains; caller becomes author', async () => {
    const { actions, service } = setup();
    const r1 = await actions.logTrial({ issueKey: 'SAG-4', ...trial(0.4) }, ME);
    const r2 = await actions.logTrial({ issueKey: 'SAG-4', ...trial(-0.3, { costsIncluded: false }) }, ME);
    assert.equal(r1.ok, true);
    assert.equal(r1.trialNumber, 1);
    assert.equal(r2.howManyTries, 2);
    assert.notEqual(r1.ledgerHead, r2.ledgerHead);
    const state = await service.load('10004');
    assert.equal(state.author, 'acct-me');
    assert.equal(state.trials.count, 2);
  });

  test('string inputs from an agent are parsed like the panel form', async () => {
    const { actions } = setup();
    const r = await actions.logTrial({ issueKey: 'SAG-4', ...trial('1.25', { observations: '252', tradeCount: '40', costsIncluded: 'true' }) }, ME);
    assert.equal(r.ok, true);
  });

  test('logging after a valid seal warns that the verdict is now VOID', async () => {
    const { actions, service } = setup();
    await service.loadDemo('10002', 'acct-me', STORIES.B);
    const r = await actions.logTrial({ issueKey: 'SAG-2', ...trial(0.2) }, ME);
    assert.equal(r.ok, true);
    assert.equal(r.verdict, 'VOID');
    assert.match(r.warnings[0], /logged after the seal/);
  });
});
