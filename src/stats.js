// Numerical primitives: standard normal CDF / inverse CDF and Welford running variance.
// Pure functions, no dependencies.

const SQRT_2PI = Math.sqrt(2 * Math.PI);

/** Standard normal density. */
export function phi(z) {
  return Math.exp(-0.5 * z * z) / SQRT_2PI;
}

/**
 * Standard normal CDF Φ(z).
 * For z >= 0 uses the all-positive series  Φ(z) = 1/2 + φ(z) · Σ z^(2n+1)/(1·3·…·(2n+1)),
 * which has no cancellation; z < 0 uses symmetry.
 */
export function normCdf(z) {
  if (Number.isNaN(z)) return NaN;
  if (z === Infinity) return 1;
  if (z === -Infinity) return 0;
  if (z < 0) return 1 - normCdf(-z);
  if (z > 40) return 1;
  let term = z;
  let sum = z;
  const z2 = z * z;
  for (let n = 1; n < 10000; n++) {
    term *= z2 / (2 * n + 1);
    sum += term;
    if (term < 1e-17 * sum) break;
  }
  return Math.min(1, 0.5 + phi(z) * sum);
}

// Peter Acklam's rational approximation to the inverse normal CDF (relative error ~1.15e-9).
const A = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
const B = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
const C = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
const D = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
const P_LOW = 0.02425;

/** Inverse standard normal CDF Φ⁻¹(p) for p in (0, 1). */
export function normInv(p) {
  if (!(p > 0 && p < 1)) throw new RangeError(`normInv needs 0 < p < 1, got ${p}`);
  if (p < P_LOW) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) /
      ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
  }
  if (p <= 1 - P_LOW) {
    const q = p - 0.5;
    const r = q * q;
    return (((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q /
      (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) /
    ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
}

/**
 * Welford running mean / variance. Immutable: `welfordAdd` returns a new state.
 * State: { n, mean, m2 }. Sample variance = m2 / (n - 1).
 */
export function welfordInit() {
  return { n: 0, mean: 0, m2: 0 };
}

export function welfordAdd(state, x) {
  const n = state.n + 1;
  const delta = x - state.mean;
  const mean = state.mean + delta / n;
  const m2 = state.m2 + delta * (x - mean);
  return { n, mean, m2 };
}

/** Sample standard deviation from a Welford state, or null when fewer than 2 observations. */
export function welfordSampleSd(state) {
  if (state.n < 2) return null;
  return Math.sqrt(state.m2 / (state.n - 1));
}
