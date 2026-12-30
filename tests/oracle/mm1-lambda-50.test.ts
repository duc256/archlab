import { it } from 'vitest';
import { verifyMM1 } from './mm1.ts';

it('M/M/1 at lambda=50/s, mu=100/s matches theory', () => {
  verifyMM1(50);
});
