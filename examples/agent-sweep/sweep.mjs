#!/usr/bin/env node
// A parameter sweep the way a coding agent runs one overnight, on data with ZERO edge:
// 20 synthetic markets x 10 lookbacks = 200 variants. Every market is seeded random noise,
// so every "winner" is luck. The sweep writes every variant,
// failures included, in the exact format Sealed Alpha imports (panel CSV or MCP log-trials).
//
//   node examples/agent-sweep/sweep.mjs [--seed 2] [--out examples/agent-sweep/out]
//
// No dependencies, no network, no market data. Same seed, same file.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const IN_SAMPLE = { start: '2021-01-04', end: '2023-12-29' };
export const MARKETS = 20;
export const LOOKBACKS = [3, 5, 8, 10, 15, 20, 30, 40, 60, 90];
export const REBALANCE_BAND = 0.1;
export const COST_PER_TURN = 0.0002; // 2 bp per unit of position traded
export const HEADER = 'params,dataWindow,sharpeAnn,observations,tradeCount,costsIncluded';

/** Weekdays from start to end inclusive, as YYYY-MM-DD. */
export function tradingDays(start, end) {
  const out = [];
  for (let d = new Date(`${start}T00:00:00Z`); d <= new Date(`${end}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** Seeded standard normals (mulberry32 + Box-Muller). */
function normals(seed) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    const u = Math.max(uniform(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * uniform());
  };
}

/** Daily returns with zero mean: there is nothing to find. */
export function noiseReturns(n, seed, dailyVol = 0.01) {
  const z = normals(seed);
  return Array.from({ length: n }, () => z() * dailyVol);
}

/**
 * Time-series momentum, sized by signal strength: position = clamp(z / 2, -1, 1), where z is the
 * lookback return in units of its own volatility. The book rebalances only when the target moves
 * by more than REBALANCE_BAND; each rebalance is a trade and pays COST_PER_TURN per unit traded.
 * The position is set at the close and earns the next day's return.
 */
export function runVariant(returns, { lookback }) {
  const daily = [];
  let pos = 0;
  let trades = 0;
  for (let t = lookback; t < returns.length; t++) {
    let sum = 0;
    let sq = 0;
    for (let k = t - lookback; k < t; k++) { sum += returns[k]; sq += returns[k] * returns[k]; }
    const sd = Math.sqrt(Math.max(sq / lookback - (sum / lookback) ** 2, 1e-12));
    const z = sum / (sd * Math.sqrt(lookback));
    const target = Math.max(-1, Math.min(1, z / 2));
    let cost = 0;
    if (Math.abs(target - pos) > REBALANCE_BAND) {
      cost = COST_PER_TURN * Math.abs(target - pos);
      pos = target;
      trades += 1;
    }
    daily.push(pos * returns[t] - cost);
  }
  const n = daily.length;
  const mean = daily.reduce((s, x) => s + x, 0) / n;
  const variance = daily.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1);
  const sharpeAnn = variance > 0 ? (mean / Math.sqrt(variance)) * Math.sqrt(252) : 0;
  return { sharpeAnn, observations: n, tradeCount: trades };
}

/** Every variant in the grid, in a fixed order. */
export function sweep({ seed = 2 } = {}) {
  const days = tradingDays(IN_SAMPLE.start, IN_SAMPLE.end);
  const window = `${IN_SAMPLE.start}..${IN_SAMPLE.end}`;
  const trials = [];
  for (let m = 1; m <= MARKETS; m++) {
    const returns = noiseReturns(days.length, seed * 1000 + m);
    for (const lookback of LOOKBACKS) {
      const r = runVariant(returns, { lookback });
      trials.push({
        params: `tsmom market=M${String(m).padStart(2, '0')} lookback=${lookback}`,
        dataWindow: window,
        sharpeAnn: Math.round(r.sharpeAnn * 100) / 100 || 0, // no negative zero
        observations: r.observations,
        tradeCount: r.tradeCount,
        costsIncluded: true,
      });
    }
  }
  return trials;
}

export function toCsv(trials) {
  return [HEADER, ...trials.map((t) => [t.params, t.dataWindow, t.sharpeAnn.toFixed(2), t.observations, t.tradeCount, t.costsIncluded ? 'yes' : 'no'].join(','))].join('\n');
}

/** What an agent would be tempted to report: the best variant, alone. */
export function bestOf(trials) {
  return trials.reduce((b, t) => (t.sharpeAnn > b.sharpeAnn ? t : b));
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const seed = Number(arg('seed', 2));
  const out = arg('out', join('examples', 'agent-sweep', 'out'));
  const trials = sweep({ seed });
  const best = bestOf(trials);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'trials.csv'), `${toCsv(trials)}\n`);
  writeFileSync(join(out, 'best.json'), `${JSON.stringify({
    candidate: {
      name: `Sweep winner (${best.params})`,
      params: best.params,
      inSampleWindow: best.dataWindow,
      holdoutWindow: '2024-01-02..2024-12-31',
      rawSharpeAnn: best.sharpeAnn,
      observations: best.observations,
      tradeCount: best.tradeCount,
      costsIncluded: true,
    },
    triesBehindIt: trials.length,
  }, null, 2)}\n`);
  const positive = trials.filter((t) => t.sharpeAnn > 0).length;
  console.log(`${trials.length} variants on zero-edge data (seed ${seed}). ${positive} had a positive Sharpe.`);
  console.log(`Best: ${best.params}  Sharpe ${best.sharpeAnn.toFixed(2)}  (${best.observations} days, ${best.tradeCount} trades)`);
  console.log(`Wrote ${join(out, 'trials.csv')} and ${join(out, 'best.json')}.`);
  console.log('Log ALL of trials.csv to Sealed Alpha, not just the best line.');
}
