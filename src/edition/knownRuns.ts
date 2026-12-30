import type { KnownRuns } from '../domain/evidenceRole.ts';

/** This edition knows no real measurement, so it never calls an imported report calibration or held-out data. */
export const KNOWN_RUNS: KnownRuns = { calibrationFit: [], calibrationOther: [], heldOut: new Map(), evaluatedProfiles: [] };
