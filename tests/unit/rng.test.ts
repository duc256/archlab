import { describe, expect, it } from 'vitest';
import {
  exponentialFrom, mix32, productIdFrom, productStreamState, serviceStreamState, streamValue,
} from '../../src/domain/rng.ts';
import { read } from './helpers.ts';
import serviceVectors from './service-vectors.json' with { type: 'json' };

interface WorkloadVectors {
  cases: { seed: number; user_index: number; product_count: number; product_ids: number[] }[];
}

describe('mix32-counter-v1', () => {
  const { cases } = JSON.parse(read('contracts/fixtures/workload-vectors.json')) as WorkloadVectors;
  it('has four shared golden cases', () => { expect(cases).toHaveLength(4); });
  it.each(cases)('matches shared vectors for seed $seed user $user_index', (c) => {
    const state = productStreamState(c.seed, c.user_index);
    expect(c.product_ids.map((_, i) => productIdFrom(streamValue(state, i), c.product_count))).toEqual(c.product_ids);
  });
  it('maps extreme values to the ends of the product range', () => {
    expect(productIdFrom(0, 100_000)).toBe(1);
    expect(productIdFrom(0xffffffff, 100_000)).toBe(100_000);
    expect(productIdFrom(0xffffffff, 1)).toBe(1);
    expect(mix32(0)).toBe(0);
  });
});

describe('service streams', () => {
  it.each(serviceVectors.cases)('matches independent vectors for user $user_index stage $stage_index', (c) => {
    const state = serviceStreamState(c.seed, c.user_index, c.stage_index);
    expect(state).toBe(c.initial_state);
    c.values.forEach((value, i) => {
      expect(streamValue(state, i)).toBe(value);
      expect(exponentialFrom(value, 100)).toBeCloseTo(c.exponential_mean_100[i] ?? NaN, 9);
    });
  });
  it('gives finite positive variates at the extremes', () => {
    for (const value of [0, 0xffffffff]) {
      const x = exponentialFrom(value, 1_000_000);
      expect(x).toBeGreaterThan(0);
      expect(Number.isFinite(x)).toBe(true);
    }
  });
});
