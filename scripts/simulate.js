// Reproduces the pitch's simulation: pure-noise strategies (zero true edge), 252 daily
// observations each, independent trials. For each N, runs many "nights" and reports the
// median best annualized Sharpe, plus the share of nights where the best exceeds 2.0.
// Seeded, no dependencies:  node scripts/simulate.js

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20261213);
let spare = null;
function gauss() {
  if (spare !== null) { const s = spare; spare = null; return s; }
  const u = Math.max(rand(), 1e-12), v = rand();
  const r = Math.sqrt(-2 * Math.log(u));
  spare = r * Math.sin(2 * Math.PI * v);
  return r * Math.cos(2 * Math.PI * v);
}

const T = 252;
function noiseSharpeAnn() {
  let sum = 0, sumSq = 0;
  for (let i = 0; i < T; i++) { const x = gauss(); sum += x; sumSq += x * x; }
  const mean = sum / T;
  const sd = Math.sqrt((sumSq - T * mean * mean) / (T - 1));
  return (mean / sd) * Math.sqrt(252);
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const plan = [[10, 4000], [100, 2000], [10000, 200]];
console.log('N trials | nights | median best Sharpe | P(best > 2.0)');
for (const [N, nights] of plan) {
  const bests = [];
  for (let k = 0; k < nights; k++) {
    let best = -Infinity;
    for (let i = 0; i < N; i++) best = Math.max(best, noiseSharpeAnn());
    bests.push(best);
  }
  const above2 = bests.filter((b) => b > 2).length / nights;
  console.log(`${String(N).padStart(8)} | ${String(nights).padStart(6)} | ${median(bests).toFixed(2).padStart(18)} | ${(above2 * 100).toFixed(0)}%`);
}
