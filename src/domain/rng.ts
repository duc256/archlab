/**
 * mix32-counter-v1 (contracts/SEMANTICS.md). All arithmetic is modulo 2^32.
 * Golden vectors: contracts/fixtures/workload-vectors.json.
 */
export const GOLDEN = 0x9e3779b9;
const TWO_32 = 4294967296;

export function mix32(input: number): number {
  let x = input >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

export function productStreamState(seed: number, userIndex: number): number {
  return mix32((seed + Math.imul(GOLDEN, userIndex + 1)) >>> 0);
}

/** Value of draw number `drawIndex` (0-based) of the counter stream starting at `initialState`. */
export function streamValue(initialState: number, drawIndex: number): number {
  return mix32((initialState + Math.imul(GOLDEN, drawIndex + 1)) >>> 0);
}

/** value * productCount < 2^32 * 1e5 < 2^53, so the product and the division are exact. */
export function productIdFrom(value: number, productCount: number): number {
  return 1 + Math.floor((value * productCount) / TWO_32);
}

export function serviceStreamState(seed: number, userIndex: number, stageIndex: number): number {
  return mix32(
    seed ^ 0xa511e9b3 ^ Math.imul(userIndex + 1, GOLDEN) ^ Math.imul(stageIndex + 1, 0x85ebca6b),
  );
}

/** Exponential variate with the given mean. u is strictly inside (0,1), so the result is finite and > 0. */
export function exponentialFrom(value: number, mean: number): number {
  const u = (value + 0.5) / TWO_32;
  return -mean * Math.log(1 - u);
}
