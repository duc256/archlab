import type { SuppliedProfile } from '../app/profiles.ts';
import { parseProfile } from '../domain/validate.ts';
// Raw text keeps the bundled profile byte-identical to the file in models/.
import text from '../../models/i5-13500-public-v1.json?raw';

/** Outcome of the held-out evaluation. It was the same for both profiles, although their errors differ. */
const EVALUATION =
  'Throughput was within 10% in two of four cases. Median and p95 latency missed their targets in all four. This applies to one computer and these four cases only.';

/** What this edition says about the illustrative profile's evaluation, or null. */
export const ILLUSTRATIVE_EVALUATION: string | null = `Completed as the uncalibrated reference. ${EVALUATION}`;

const parsed = parseProfile(text);
if (!parsed.ok) throw new Error(`Bundled profile is invalid: ${parsed.errors.join('; ')}`);

/** The partially calibrated profile of this edition, or null if it has none. */
export const CALIBRATED: SuppliedProfile | null = {
  profile: parsed.value,
  title: 'i5-13500, partially calibrated (public edition)',
  status: [
    'Partially calibrated research artifact, not a validated predictor',
    'Only for one computer: Core i5-13500, Windows 11, Docker Desktop',
    'Held-out evaluation completed: most accuracy targets were missed',
  ],
  summary: 'Predicted with a partially calibrated model of one reference computer. It missed most accuracy targets in the held-out evaluation.',
  sources: [
    ['This edition', 'A derivative of the profile that was evaluated. All numbers are the same. Only its ID and its list of sources were rewritten for publication.'],
    ['CPU totals', 'Measured: average CPU time per request over ten InfraForge runs, five each with 50 and 100 users. PostgreSQL excludes its idle CPU use.'],
    ['Request and response split', 'Assumed. Only the total for the load balancer and for the API was measured.'],
    ['Fixed distributions', 'Assumed. Variation between requests was not measured.'],
    ['Users to load balancer', 'Estimated from leftover latency in the same runs. It includes some waiting, so it is not a true network delay.'],
    ['Between services', 'Assumed. Same value as the illustrative profile.'],
    ['Held-out evaluation', `Completed after this profile was frozen. ${EVALUATION} Tail latency was closer than with the illustrative profile, but median latency was further off. The limitations list was written before this evaluation.`],
  ],
};
