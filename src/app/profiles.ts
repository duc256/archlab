import { jsonEqual } from '../domain/equality.ts';
import type { Experiment, ModelProfile } from '../domain/types.ts';
import { CALIBRATED, ILLUSTRATIVE_EVALUATION } from '../edition/calibratedProfile.ts';
import { ILLUSTRATIVE_PROFILE } from './presets.ts';

export interface SuppliedProfile {
  readonly profile: ModelProfile;
  readonly title: string;
  /** Short statements about how far the numbers can be trusted, most important first. */
  readonly status: readonly string[];
  /** One sentence for reports. */
  readonly summary: string;
  /** Where each group of values comes from. */
  readonly sources: readonly (readonly [string, string])[];
}

const ILLUSTRATIVE: SuppliedProfile = {
  profile: ILLUSTRATIVE_PROFILE,
  title: 'Illustrative (default)',
  status: ['Illustrative and uncalibrated'],
  summary: 'Predicted with an illustrative, uncalibrated model.',
  sources: [
    ['All values', 'Assumed. None was measured.'],
    ...(ILLUSTRATIVE_EVALUATION === null ? [] : [['Held-out evaluation', ILLUSTRATIVE_EVALUATION] as const]),
  ],
};

/** The default comes first. */
export const SUPPLIED_PROFILES: readonly SuppliedProfile[] = CALIBRATED === null ? [ILLUSTRATIVE] : [ILLUSTRATIVE, CALIBRATED];

const sameId = (profile: ModelProfile): SuppliedProfile | undefined =>
  SUPPLIED_PROFILES.find((s) => s.profile.profile_id === profile.profile_id);

/** The supplied profile with exactly these contents. A matching ID alone proves nothing. */
export const suppliedProfile = (profile: ModelProfile): SuppliedProfile | null =>
  SUPPLIED_PROFILES.find((s) => jsonEqual(s.profile, profile)) ?? null;

export interface ProfileDescription {
  readonly status: readonly string[];
  readonly summary: string;
}

export function describeProfile(profile: ModelProfile): ProfileDescription {
  const supplied = suppliedProfile(profile);
  if (supplied !== null) return supplied;
  if (sameId(profile) !== undefined) {
    return {
      status: ['Modified: it has the ID of a supplied profile but different contents'],
      summary: 'Predicted with a modified profile that still has the ID of a supplied one. Do not treat it as that profile.',
    };
  }
  return profile.kind === 'illustrative'
    ? { status: ['Custom, illustrative and uncalibrated'], summary: ILLUSTRATIVE.summary }
    : { status: ['Custom: claims calibration, which ArchLab has not checked'], summary: 'Predicted. The profile claims calibration, which ArchLab has not checked.' };
}

/** The supplied profile that an edited copy came from; otherwise the default. */
export const originOf = (profile: ModelProfile): SuppliedProfile =>
  SUPPLIED_PROFILES.find((s) => profile.profile_id === `${s.profile.profile_id}-edited`) ?? sameId(profile) ?? ILLUSTRATIVE;

/** An edited copy must not keep the supplied profile's name or its claim to calibration in exports. */
export function editedProfile(next: ModelProfile): ModelProfile {
  const source = sameId(next)?.profile;
  if (source === undefined || jsonEqual(next, source)) return next;
  const renamed = { ...next, profile_id: `${source.profile_id}-edited` };
  if (source.kind !== 'calibrated') return renamed;
  return {
    ...renamed,
    kind: 'illustrative',
    calibration_refs: [],
    limitations: [
      `Edited copy of ${source.profile_id}. Its values are no longer the calibrated ones; the remaining limitations describe the original.`,
      ...next.limitations,
    ],
  };
}

/** How a scenario departs from the conditions the calibrated profile was fitted in. */
export function outsideCalibration(profile: ModelProfile, experiment: Experiment): readonly string[] {
  if (CALIBRATED === null || !jsonEqual(profile, CALIBRATED.profile)) return [];
  const { application, database } = experiment.architecture;
  const { virtual_users: users, think_time_ms: think } = experiment.workload;
  const checks: readonly (readonly [boolean, string])[] = [
    [users >= 50 && users <= 100, `${users.toLocaleString('en-US')} users (calibrated with 50 to 100)`],
    [think === 100, `${think} ms think time (100 ms)`],
    [application.replicas === 1, `${application.replicas} API replicas (1)`],
    [application.cpu_millicores === 1000, `${application.cpu_millicores}m API CPU (1000m)`],
    [application.db_pool_size === 10, `${application.db_pool_size} connections per replica (10)`],
    [database.cpu_millicores === 2000, `${database.cpu_millicores}m PostgreSQL CPU (2000m)`],
  ];
  return checks.filter(([ok]) => !ok).map(([, text]) => text);
}
