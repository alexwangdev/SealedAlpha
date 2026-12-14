import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { sweep, toCsv, bestOf, HEADER, tradingDays } from '../examples/agent-sweep/sweep.mjs';
import { parseTrialBatch, BATCH_MAX_ROWS } from '../src/batch.js';
import { createService, computeVerdict } from '../src/service.js';
import { evaluateVerdict } from '../src/engine/verdict.js';

const memoryStore = () => { const m = new Map(); return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } }; };

describe('examples/agent-sweep', () => {
  const trials = sweep();
  const best = bestOf(trials);

  test('is deterministic: same seed, same sweep; another seed, another sweep', () => {
    assert.deepEqual(sweep({ seed: 2 }), trials);
    assert.notDeepEqual(sweep({ seed: 3 }), trials);
  });

  test('200 variants over the in-sample weekdays, costs included, enough trades to clear the trade gate', () => {
    assert.equal(trials.length, 200);
    assert.equal(tradingDays('2021-01-04', '2021-01-10').length, 5);
    for (const t of trials) {
      assert.equal(t.costsIncluded, true);
      assert.ok(t.tradeCount >= 30, t.params);
      assert.equal(t.dataWindow, '2021-01-04..2023-12-29');
    }
  });

  test('the data has no edge: the average variant earns about nothing', () => {
    const mean = trials.reduce((s, t) => s + t.sharpeAnn, 0) / trials.length;
    assert.ok(Math.abs(mean) < 0.3, `mean Sharpe ${mean}`);
  });

  test('its CSV is exactly what the panel import and MCP log-trials accept, within the row cap', () => {
    const csv = toCsv(trials);
    assert.equal(csv.split('\n')[0], HEADER);
    const parsed = parseTrialBatch(csv);
    assert.equal(parsed.length, 200);
    assert.ok(parsed.length <= BATCH_MAX_ROWS);
    assert.deepEqual(parsed.map((p) => p.sharpeAnn), trials.map((t) => t.sharpeAnn));
  });

  test('the story: the winner looks real as one try and fails as one of 200', async () => {
    const alone = evaluateVerdict({
      rawSharpeAnn: best.sharpeAnn, observations: best.observations, trialCount: 1, trialSharpeSdAnn: null,
      costsIncluded: true, tradeCount: best.tradeCount, holdoutSharpeAnn: null, sealState: 'missing',
    });
    assert.ok(alone.confidence >= 0.95, `alone ${alone.confidence}`);

    const svc = createService({ store: memoryStore(), now: () => '2026-12-13T00:00:00.000Z' });
    const issue = { id: '20001', key: 'SWP-1' };
    await svc.logTrials(issue, 'agent', parseTrialBatch(toCsv(trials)));
    await svc.saveCandidate(issue, 'agent', {
      name: 'Sweep winner', hypothesis: 'Momentum persists', params: best.params, successBar: 'b',
      inSampleWindow: '2021-01-04..2023-12-29', holdoutWindow: '2024-01-02..2024-12-31',
      maxLoss: '8%', killSwitchOwner: 'Risk', rawSharpeAnn: best.sharpeAnn, observations: best.observations,
      tradeCount: best.tradeCount, costsIncluded: true,
    });
    const v = computeVerdict(await svc.load(issue));
    assert.equal(v.trialCount, 200);
    assert.equal(v.verdict, 'FAIL');
    assert.ok(v.confidence < 0.5, `with 200 tries ${v.confidence}`);
    assert.match(v.reasons[0], /^Not distinguishable from luck/);
  });
});
