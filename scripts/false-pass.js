// How often does luck pass? Runs simulated strategies through the app's own verdict engine.
// Seeded and deterministic, no dependencies:  node scripts/false-pass.js   (under a minute)
//
// Every strategy is normally distributed daily returns, costs included, with enough trades. The best in-sample
// Sharpe of N independent tries becomes the candidate. It is sealed, then gets one year of
// holdout from the same process. The trial-Sharpe SD comes from the tries that were logged.

import { pathToFileURL } from 'node:url';
import { evaluateVerdict } from '../src/engine/verdict.js';
import { welfordInit, welfordAdd, welfordSampleSd } from '../src/engine/stats.js';

const YEAR = 252;
const IN_SAMPLE = 3 * YEAR;

function gaussians(seed) {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  return () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    const r = Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12)));
    const v = 2 * Math.PI * rand();
    spare = r * Math.sin(v);
    return r * Math.cos(v);
  };
}

/** Annualized sample Sharpe of `days` simulated daily returns whose true annualized Sharpe is `trueSharpe`. */
function sampleSharpe(gauss, days, trueSharpe) {
  const drift = trueSharpe / Math.sqrt(YEAR);
  let sum = 0;
  let sq = 0;
  for (let i = 0; i < days; i++) { const x = drift + gauss(); sum += x; sq += x * x; }
  const mean = sum / days;
  return (mean / Math.sqrt((sq - days * mean * mean) / (days - 1))) * Math.sqrt(YEAR);
}

function judge({ best, holdout, days, trialCount, sd }) {
  return evaluateVerdict({
    rawSharpeAnn: best, observations: days, trialCount, trialSharpeSdAnn: sd,
    costsIncluded: true, tradeCount: 250, holdoutSharpeAnn: holdout, sealState: 'valid',
  });
}

/**
 * Run `runs` independent searches of N tries. Each search is judged twice: with all N tries
 * logged, and with only the winner logged (N = 1 claimed).
 */
export function simulate({ n, runs, trueSharpe = 0, days = IN_SAMPLE, seed }) {
  const gauss = gaussians(seed);
  const tally = { all: { bar: 0, pass: 0 }, winnerOnly: { bar: 0, pass: 0 } };
  for (let r = 0; r < runs; r++) {
    let w = welfordInit();
    let best = -Infinity;
    for (let i = 0; i < n; i++) {
      const s = sampleSharpe(gauss, days, trueSharpe);
      w = welfordAdd(w, s);
      if (s > best) best = s;
    }
    const holdout = sampleSharpe(gauss, YEAR, trueSharpe);
    const judged = {
      all: judge({ best, holdout, days, trialCount: n, sd: welfordSampleSd(w) }),
      winnerOnly: judge({ best, holdout, days, trialCount: 1, sd: null }),
    };
    for (const k of Object.keys(judged)) {
      if (judged[k].confidence >= 0.95) tally[k].bar++;
      if (judged[k].verdict === 'PASS') tally[k].pass++;
    }
  }
  const share = (t) => ({ bar: t.bar / runs, pass: t.pass / runs });
  return { all: share(tally.all), winnerOnly: share(tally.winnerOnly) };
}

const NOISE = [[1, 4000], [10, 4000], [100, 2000], [1000, 1000]];

export function report() {
  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  const row = (label, n, logged, runs, r) => `| ${label} | ${n} | ${logged} | ${runs} | ${pct(r.bar)} | ${pct(r.pass)} |`;
  const noise = NOISE.map(([n, runs], i) => ({ n, runs, r: simulate({ n, runs, seed: 1001 + i }) }));
  const edge = (years, seed) => simulate({ n: 3, runs: 4000, trueSharpe: 1, days: years * YEAR, seed }).all;
  return [
    '| Strategy | Tries made | Tries logged | Runs | Clears the 95% luck bar | Verdict PASS |',
    '|---|---|---|---|---|---|',
    ...noise.map(({ n, runs, r }) => row('Pure noise, all logged', n, n, runs, r.all)),
    ...noise.map(({ n, runs, r }) => row('Pure noise, only the winner logged', n, 1, runs, r.winnerOnly)),
    row('Honest edge (true Sharpe 1.0), 3 years', 3, 3, 4000, edge(3, 2001)),
    row('Honest edge (true Sharpe 1.0), 10 years', 3, 3, 4000, edge(10, 2002)),
  ].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) console.log(report());
