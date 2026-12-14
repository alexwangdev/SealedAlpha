import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createService, computeVerdict, INDEX_KEY, issueStorageKey, ValidationError } from '../src/service.js';
import { createDemoSetup, pickIssueType, parseProjectKey, DEMO_ITEMS } from '../src/demo-setup.js';
import { STORIES } from '../src/demo.js';

function memoryStore() {
  const m = new Map();
  return {
    m,
    get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined),
    set: async (k, v) => { m.set(k, structuredClone(v)); },
    delete: async (k) => { m.delete(k); },
  };
}

function setupWith({ types = [{ id: '10', name: 'Task', subtask: false }], failOn = null, admin = true } = {}) {
  const store = memoryStore();
  const cleared = [];
  const service = createService({ store, onCleared: async (ref) => { cleared.push(ref.id); } });
  const created = [];
  const seals = [];
  let next = 100;
  const jira = {
    issueTypes: async () => types,
    createIssue: async (projectKey, typeId, summary) => {
      if (failOn !== null && created.length === failOn) throw new Error('400');
      const issue = { id: String(next++), key: `${projectKey}-${created.length + 1}` };
      created.push({ ...issue, typeId, summary });
      return issue;
    },
  };
  const demo = createDemoSetup({ service, jira, publishSeal: async (issue, seal) => { seals.push(issue.key); }, isAdmin: async () => admin });
  return { store, service, demo, created, seals, cleared };
}

describe('one-click demo setup', () => {
  test('creates three work items with stories A, B, C: FAIL, PASS, VOID, and seal comments for B and C', async () => {
    const { service, demo, created, seals } = setupWith();
    const r = await demo.setup('acct-judge', ' sag ');
    assert.deepEqual(r.created.map((c) => [c.story, c.key]), [['A', 'SAG-1'], ['B', 'SAG-2'], ['C', 'SAG-3']]);
    assert.equal(r.issueType, 'Task');
    assert.deepEqual(created.map((c) => c.summary), DEMO_ITEMS.map((d) => d.summary));
    assert.deepEqual(seals, ['SAG-2', 'SAG-3']);
    const verdicts = [];
    for (const c of r.created) verdicts.push(computeVerdict(await service.load(c)).verdict);
    assert.deepEqual(verdicts, ['FAIL', 'PASS', 'VOID']);
    const index = await service.index();
    assert.ok(Object.values(index).every((e) => e.demo === true));
  });

  test('rejects a bad project key and a project with no usable type, creating nothing', async () => {
    const { demo, created } = setupWith({ types: [{ id: '5', name: 'Sub-task', subtask: true }] });
    await assert.rejects(demo.setup('a', 'not a key!'), ValidationError);
    await assert.rejects(demo.setup('a', 'SAG'), /no issue type/);
    await assert.rejects(demo.setup(null, 'SAG'), /could not identify/);
    assert.equal(created.length, 0);
  });

  test('if Jira refuses partway, the error names what was already created', async () => {
    const { demo } = setupWith({ failOn: 1 });
    await assert.rejects(demo.setup('a', 'SAG'), /Created so far: SAG-1\./);
  });

  test('prefers Task or Story, skips sub-tasks', () => {
    assert.equal(pickIssueType([{ id: '1', name: 'Bug' }, { id: '2', name: 'Story' }]).id, '2');
    assert.equal(pickIssueType([{ id: '3', name: '子任务', subtask: true }, { id: '4', name: '任务' }]).id, '4');
    assert.equal(pickIssueType([{ id: '1', name: 'Bug' }]).id, '1');
    assert.equal(pickIssueType([]), null);
    assert.equal(parseProjectKey('mrwr'), 'MRWR');
  });
});

describe('demo records stay apart from real ones', () => {
  const realTrial = { params: 'p', dataWindow: 'w', sharpeAnn: 1.1, observations: 252, tradeCount: 40, costsIncluded: true };

  test('a demo never replaces a real ledger', async () => {
    const { service } = setupWith();
    await service.logTrial({ id: '7', key: 'REAL-1' }, 'acct-a', realTrial);
    await assert.rejects(service.loadDemo({ id: '7', key: 'REAL-1' }, 'acct-a', STORIES.A), /real ledger/);
    const state = await service.load('7');
    assert.equal(state.trials.count, 1);
    assert.notEqual(state.demo, true);
  });

  test('a demo can replace another demo', async () => {
    const { service } = setupWith();
    await service.loadDemo({ id: '8', key: 'D-1' }, 'a', STORIES.A);
    await service.loadDemo({ id: '8', key: 'D-1' }, 'a', STORIES.B);
    assert.equal(computeVerdict(await service.load('8')).verdict, 'PASS');
  });

  test('clear removes demo records only, from storage, index and JQL property', async () => {
    const { store, service, demo, cleared } = setupWith();
    await service.logTrial({ id: '7', key: 'REAL-1' }, 'acct-a', realTrial);
    await demo.setup('acct-a', 'SAG');
    const r = await demo.clear('acct-admin');
    assert.deepEqual(r.cleared.map((c) => c.key).sort(), ['SAG-1', 'SAG-2', 'SAG-3']);
    assert.deepEqual(cleared.sort(), ['100', '101', '102']);
    assert.deepEqual(Object.keys(await store.get(INDEX_KEY)), ['7']);
    assert.equal(store.m.has(issueStorageKey('100')), false);
    assert.equal((await service.load('7')).trials.count, 1);
    // the cleared work item can take a demo again
    await service.loadDemo({ id: '100', key: 'SAG-1' }, 'a', STORIES.C);
  });

  test('only Jira administrators can clear; nothing changes otherwise', async () => {
    const { store, demo } = setupWith({ admin: false });
    await demo.setup('acct-a', 'SAG');
    await assert.rejects(demo.clear('acct-a'), /Only Jira administrators/);
    assert.equal(Object.keys(await store.get(INDEX_KEY)).length, 3);
  });
});
