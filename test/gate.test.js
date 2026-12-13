import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { checkTransition } from '../src/gate.js';
import { STORIES } from '../src/demo.js';
import { createService } from '../src/service.js';

const at = () => '2026-12-13T00:00:00Z';
const deps = (state, { idFor = { 'MRWR-1': '10001' } } = {}) => ({
  resolveIssueId: async (key) => idFor[key] ?? null,
  loadState: async (id) => (id === '10001' ? state : undefined),
});

describe('workflow gate', () => {
  test('Story A (FAIL) is blocked; message names the verdict and top reason', async () => {
    const r = await checkTransition({ issue: { key: 'MRWR-1' } }, deps(STORIES.A(at)));
    assert.equal(r.result, false);
    assert.match(r.errorMessage, /^Sealed Alpha verdict is FAIL: Not distinguishable from luck/);
  });

  test('Story B (PASS) is allowed', async () => {
    assert.deepEqual(await checkTransition({ issue: { key: 'MRWR-1' } }, deps(STORIES.B(at))), { result: true });
  });

  test('Story C (VOID) is blocked with the seal reason', async () => {
    const r = await checkTransition({ issue: { key: 'MRWR-1' } }, deps(STORIES.C(at)));
    assert.equal(r.result, false);
    assert.match(r.errorMessage, /VOID: Seal hash does not match/);
  });

  test('an issue id in the args is used directly, without a lookup', async () => {
    const r = await checkTransition({ issue: { id: 10001 } }, {
      resolveIssueId: async () => { throw new Error('should not be called'); },
      loadState: async (id) => (id === '10001' ? STORIES.B(at) : undefined),
    });
    assert.equal(r.result, true);
  });

  test('independent override on Story A lets the transition through', async () => {
    const m = new Map();
    const store = { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, structuredClone(v)); } };
    const svc = createService({ store, now: at });
    await svc.loadDemo('10001', 'acct-bob', STORIES.A);
    await svc.recordOverride('10001', 'acct-bob', { reason: 'Paper-trade only' });
    const state = await svc.load('10001');
    assert.deepEqual(await checkTransition({ issue: { key: 'MRWR-1' } }, deps(state)), { result: true });
  });

  describe('fails closed', () => {
    test('no record on the issue', async () => {
      const r = await checkTransition({ issue: { key: 'MRWR-1' } }, deps(undefined));
      assert.equal(r.result, false);
      assert.match(r.errorMessage, /no strategy record/);
    });
    test('unknown issue key', async () => {
      const r = await checkTransition({ issue: { key: 'NOPE-9' } }, deps(STORIES.B(at)));
      assert.equal(r.result, false);
    });
    test('missing issue in args', async () => {
      assert.equal((await checkTransition({}, deps(STORIES.B(at)))).result, false);
      assert.equal((await checkTransition(undefined, deps(STORIES.B(at)))).result, false);
    });
    test('storage error', async () => {
      const r = await checkTransition({ issue: { key: 'MRWR-1' } }, {
        resolveIssueId: async () => '10001',
        loadState: async () => { throw new Error('KVS down'); },
      });
      assert.equal(r.result, false);
      assert.match(r.errorMessage, /fail closed/);
    });
    test('issue lookup error', async () => {
      const r = await checkTransition({ issue: { key: 'MRWR-1' } }, {
        resolveIssueId: async () => { throw new Error('403'); },
        loadState: async () => STORIES.B(at),
      });
      assert.equal(r.result, false);
    });
    test('record with no candidate', async () => {
      const r = await checkTransition({ issue: { key: 'MRWR-1' } }, deps({ ...STORIES.A(at), candidate: null }));
      assert.equal(r.result, false);
      assert.match(r.errorMessage, /no candidate/);
    });
  });
});
