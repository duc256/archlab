import { canonicalJson, fingerprint } from './fingerprint.ts';
import type { ModelProfile, SharedResult } from './types.ts';

/**
 * What ArchLab knows about particular InfraForge runs, all by fingerprint. It is kept apart from the profiles and
 * reports, which are frozen. The lists themselves are in src/edition/knownRuns.ts.
 */
export interface KnownRuns {
  /** IDs of runs that a supplied profile was fitted to. */
  readonly calibrationFit: readonly string[];
  /** IDs of runs from the same campaign that were not used in the fit. */
  readonly calibrationOther: readonly string[];
  /** Held-out runs: the ID, then the whole report. */
  readonly heldOut: ReadonlyMap<string, string>;
  /** Profiles whose predictions were frozen before the held-out runs. */
  readonly evaluatedProfiles: readonly string[];
}

export type EvidenceRole = 'calibration_fit' | 'calibration_other' | 'held_out' | 'altered';

/** The role of a measured report in the calibration and evaluation, or null when ArchLab does not know the run. */
export function evidenceRole(report: SharedResult, known: KnownRuns): EvidenceRole | null {
  if (report.result_type !== 'measured') return null;
  const id = fingerprint(report.result_id);
  if (known.calibrationFit.includes(id)) return 'calibration_fit';
  if (known.calibrationOther.includes(id)) return 'calibration_other';
  const contents = known.heldOut.get(id);
  if (contents === undefined) return null;
  return contents === fingerprint(canonicalJson(report)) ? 'held_out' : 'altered';
}

export const wasEvaluated = (profile: ModelProfile, known: KnownRuns): boolean =>
  known.evaluatedProfiles.includes(fingerprint(canonicalJson(profile)));

export const EVIDENCE_LABELS: Readonly<Record<EvidenceRole, string>> = {
  calibration_fit: 'Calibration run: used to fit the partially calibrated profile.',
  calibration_other: 'Calibration campaign run: not used in the fit, but not held out either.',
  held_out: 'Held-out evaluation run: measured after the predictions were frozen.',
  altered: 'This report has the ID of a held-out evaluation run, but its contents were changed.',
};
