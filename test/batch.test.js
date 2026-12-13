import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readCsv, parseTrialBatch, BatchValidationError, BATCH_MAX_ROWS, TRIAL_COLUMNS } from '../src/batch.js';
import { createService, computeVerdict } from '../src/service.js';
import { createActions } from '../src/actions.js';
import { scaledSharpes } from '../src/demo.js';

function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : undefined; },
    async set(k, v) { m.set(k, JSON.stringify(v)); },
    raw: m,
  };
}
const makeService = () => createService({ store: memoryStore(), now: () => '2026-12-13T00:00:00.000Z' });

const HEADER = TRIAL_COLUMNS.join(',');
const sweepRows = (n) => scaledSharpes(n, 1.85, 7).map((s, i) => ({
  params: `lookback=${10 + i}, z=1.5`, dataWindow: '2021-01-04..2021-12-31',
  sharpeAnn: Math.round(s * 1e6) / 1e6, observations: 252, tradeCount: 100 + i, costsIncluded: i % 7 !== 0,
}));
const toCsv = (rows) => [HEADER, ...rows.map((r) =>
  [`"${r.params.replace(/"/g, '""')}"`, r.dataWindow, r.sharpeAnn, r.observations, r.tradeCount, r.costsIncluded].join(','))].join('\n');

const CANDIDATE = {
  name: 'Sweep winner', hypothesis: 'h', params: 'lookback=20', successBar: 'b', inSampleWindow: '2021-01-04..2021-12-31', holdoutWindow: '2022-01-03..2022-12-30',
  maxLoss: '8%', killSwitchOwner: 'Risk', rawSharpeAnn: 1.85, observations: 252, tradeCount: 184, costsIncluded: true,
};

describe('CSV reader', () => {
  test('quoted fields with commas, doubled quotes and newlines; CRLF; line numbers', () => {
    const recs = readCsv('a,b\r\n"x, y","say ""hi"""\r\n"multi\nline",2\n\n3,4\n');
    assert.deepEqual(recs.map((r) => r.fields), [['a', 'b'], ['x, y', 'say "hi"'], ['multi\nline', '2'], ['3', '4']]);
    assert.deepEqual(recs.map((r) => r.line), [1, 2, 3, 6]);
  });

  test('an unclosed quote is an error', () => {
    assert.throws(() => readCsv('a,b\n"open,1\n'), BatchValidationError);
  });
});

describe('batch validation', () => {
  test('200-row CSV parses in order', () => {
    const rows = sweepRows(200);
    const trials = parseTrialBatch(toCsv(rows));
    assert.equal(trials.length, 200);
    assert.equal(trials[0].params, 'lookback=10, z=1.5');
    assert.equal(trials[199].sharpeAnn, rows[199].sharpeAnn);
    assert.equal(trials[0].costsIncluded, false);
    assert.equal(trials[1].costsIncluded, true);
  });

  test('header columns may come in any order; a BOM is ignored', () => {
    const t = parseTrialBatch('﻿costsIncluded,tradeCount,observations,sharpeAnn,dataWindow,params\nyes,40,252,0.5,2021,p1\n');
    assert.deepEqual(t, [{ params: 'p1', dataWindow: '2021', sharpeAnn: 0.5, observations: 252, tradeCount: 40, costsIncluded: true }]);
  });

  test('bad header: missing, unknown and repeated columns are named', () => {
    const e = assert.throws(() => parseTrialBatch('params,sharpe,sharpeAnn,observations,tradeCount,costsIncluded,params\n'), BatchValidationError);
    assert.throws(() => parseTrialBatch('params,sharpe\n'), /missing dataWindow.*unknown sharpe/);
    assert.throws(() => parseTrialBatch(`${HEADER},params\nx`), /repeated params/);
  });

  test('every bad row is reported with its line number; nothing is returned', () => {
    const csv = [HEADER,
      'ok,2021,0.5,252,40,true',
      'bad,2021,abc,252,40,true',
      'bad,2021,0.5,252,40,maybe',
      'short,2021,0.5',
      ',2021,0.5,252,40,true'].join('\n');
    try {
      parseTrialBatch(csv);
      assert.fail('should throw');
    } catch (e) {
      assert.ok(e instanceof BatchValidationError);
      assert.deepEqual(e.errors.map((x) => x.line), [3, 4, 5, 6]);
      assert.match(e.message, /^Nothing was imported/);
      assert.match(e.message, /Line 3: Annualized Sharpe must be a number/);
      assert.match(e.message, /Line 4: Costs included must be true or false/);
      assert.match(e.message, /Line 5: expected 6 values, found 3/);
      assert.match(e.message, /Line 6: Parameters summary is required/);
    }
  });

  test('cap: 1000 rows accepted, 1001 rejected', () => {
    assert.equal(parseTrialBatch(toCsv(sweepRows(BATCH_MAX_ROWS))).length, BATCH_MAX_ROWS);
    assert.throws(() => parseTrialBatch(toCsv(sweepRows(BATCH_MAX_ROWS + 1))), /At most 1000 rows/);
  });

  test('empty input, header only, and JSON forms', () => {
    assert.throws(() => parseTrialBatch(''), /Paste a CSV/);
    assert.throws(() => parseTrialBatch(HEADER), /no trial rows/);
    const rows = sweepRows(3);
    assert.equal(parseTrialBatch(JSON.stringify(rows)).length, 3);
    assert.equal(parseTrialBatch(rows).length, 3);
    assert.throws(() => parseTrialBatch('[1, {"params": "x"}]'), (e) => e.errors.length === 2 && /Trial 1: must be an object/.test(e.message));
    assert.throws(() => parseTrialBatch('[{"bad json"'), /not valid JSON/);
    assert.throws(() => parseTrialBatch('[]'), /empty/);
    assert.throws(() => parseTrialBatch(JSON.stringify([{ ...rows[0], costsIncluded: 'sure' }])), /Trial 1: Costs included/);
  });
});

describe('import into the ledger', () => {
  test('200 imported rows give the same count, head, threshold and verdict as logging one by one', async () => {
    const rows = sweepRows(200);
    const bulk = makeService();
    const single = makeService();
    await bulk.logTrials('1', 'acct-a', parseTrialBatch(toCsv(rows)));
    for (const r of rows) await single.logTrial('1', 'acct-a', r);
    await bulk.saveCandidate('1', 'acct-a', CANDIDATE);
    await single.saveCandidate('1', 'acct-a', CANDIDATE);
    const [a, b] = [await bulk.load('1'), await single.load('1')];
    assert.equal(a.trials.count, 200);
    assert.equal(a.trials.count, b.trials.count);
    assert.equal(a.trials.chainHead, b.trials.chainHead);
    assert.equal(a.trials.baseHash, b.trials.baseHash);
    const [va, vb] = [computeVerdict(a), computeVerdict(b)];
    assert.equal(va.threshold, vb.threshold);
    assert.equal(va.confidence, vb.confidence);
    assert.equal(va.verdict, vb.verdict);
  });

  test('one bad row imports nothing: storage untouched', async () => {
    const store = memoryStore();
    const svc = createService({ store, now: () => '2026-12-13T00:00:00.000Z' });
    await svc.logTrial('1', 'acct-a', sweepRows(1)[0]);
    const before = JSON.stringify([...store.raw.entries()]);
    const rows = sweepRows(200);
    const csv = toCsv(rows).split('\n');
    csv[150] = csv[150].replace(/,true$|,false$/, ',perhaps');
    assert.throws(() => parseTrialBatch(csv.join('\n')), /Line 151/);
    assert.equal(JSON.stringify([...store.raw.entries()]), before);
  });
});

describe('MCP log-trials', () => {
  const ISSUES = { 'SAG-1': '10001', 'SAG-2': '10002' };
  const EDITABLE = new Set(['10001']);
  const ME = { principal: { accountId: 'acct-me' } };
  function setup() {
    const service = makeService();
    const actions = createActions({
      service,
      resolveIssue: async (key) => (ISSUES[key] ? { id: ISSUES[key], key } : null),
      canEdit: async (id) => EDITABLE.has(id),
    });
    return { service, actions };
  }

  test('logs a CSV sweep in order, as the caller', async () => {
    const { service, actions } = setup();
    const r = await actions.logTrials({ issueKey: 'SAG-1', trials: toCsv(sweepRows(25)) }, ME);
    assert.equal(r.ok, true);
    assert.equal(r.logged, 25);
    assert.equal(r.firstTrialNumber, 1);
    assert.equal(r.howManyTries, 25);
    const s = await service.load('10001');
    assert.equal(s.trials.recent[0].loggedBy, 'acct-me');
    assert.equal(s.issueKey, 'SAG-1');
  });

  test('JSON array form works and numbers continue from the existing ledger', async () => {
    const { actions } = setup();
    await actions.logTrials({ issueKey: 'SAG-1', trials: JSON.stringify(sweepRows(3)) }, ME);
    const r = await actions.logTrials({ issueKey: 'SAG-1', trials: JSON.stringify(sweepRows(2)) }, ME);
    assert.equal(r.firstTrialNumber, 4);
    assert.equal(r.howManyTries, 5);
  });

  test('one bad row: nothing logged, error names the row', async () => {
    const { service, actions } = setup();
    const rows = sweepRows(10);
    rows[4].sharpeAnn = 'NaN?';
    const r = await actions.logTrials({ issueKey: 'SAG-1', trials: JSON.stringify(rows) }, ME);
    assert.equal(r.ok, false);
    assert.match(r.error, /Nothing was imported.*Trial 5/);
    assert.equal((await service.load('10001')).trials.count, 0);
  });

  test('no edit permission: refused before parsing', async () => {
    const { actions } = setup();
    const r = await actions.logTrials({ issueKey: 'SAG-2', trials: 'garbage' }, ME);
    assert.equal(r.ok, false);
    assert.match(r.error, /permission to edit SAG-2, so the trials were not logged/);
  });

  test('logging after a seal warns that the verdict is now VOID', async () => {
    const { service, actions } = setup();
    await actions.logTrials({ issueKey: 'SAG-1', trials: JSON.stringify(sweepRows(3)) }, ME);
    await service.saveCandidate('10001', 'acct-me', CANDIDATE);
    await service.seal('10001', 'acct-me');
    const r = await actions.logTrials({ issueKey: 'SAG-1', trials: JSON.stringify(sweepRows(2)) }, ME);
    assert.equal(r.ok, true);
    assert.match(r.warnings[0], /VOID/);
  });
});
