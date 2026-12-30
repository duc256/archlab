import { describe, expect, it } from 'vitest';
import { ILLUSTRATIVE_PROFILE } from '../../src/app/presets.ts';
import { describeProfile, editedProfile, originOf, outsideCalibration, SUPPLIED_PROFILES, suppliedProfile } from '../../src/app/profiles.ts';
import { compareRuns } from '../../src/domain/runComparison.ts';
import { validateProfile } from '../../src/domain/validate.ts';
import { predict } from '../../src/engine/report.ts';
import { illustrative, loadExperiment } from './helpers.ts';

describe('supplied profiles', () => {
  it('start with the illustrative one, exactly as in its file', () => {
    expect(SUPPLIED_PROFILES[0]?.profile).toBe(ILLUSTRATIVE_PROFILE);
    expect(ILLUSTRATIVE_PROFILE).toEqual(illustrative());
    expect(describeProfile(ILLUSTRATIVE_PROFILE).summary).toMatch(/uncalibrated/);
  });

  it.each(SUPPLIED_PROFILES.map((s) => [s.profile.profile_id, s.profile] as const))('%s is recognized only when every value matches', (_id, profile) => {
    const changed = { ...profile, links: { ...profile.links, host_one_way_us: profile.links.host_one_way_us + 1 } };
    expect(validateProfile(profile).ok).toBe(true);
    expect(suppliedProfile(profile)?.profile).toBe(profile);
    expect(suppliedProfile(changed)).toBeNull();
    expect(describeProfile(changed).status.join()).toMatch(/Modified/);

    const edited = editedProfile(changed);
    expect(edited).toMatchObject({ profile_id: `${profile.profile_id}-edited`, kind: 'illustrative', calibration_refs: [] });
    expect(validateProfile(edited).ok).toBe(true);
    expect(originOf(edited).profile).toBe(profile);
    expect(editedProfile(profile)).toBe(profile);
  });

  it('never repeats a calibration claim it has not checked', () => {
    const custom = { ...ILLUSTRATIVE_PROFILE, profile_id: 'mine', kind: 'calibrated' as const, calibration_refs: ['r'] };
    expect(describeProfile(custom).status.join()).toMatch(/not checked/);
    expect(describeProfile({ ...custom, kind: 'illustrative', calibration_refs: [] }).status.join()).toMatch(/Custom, illustrative and uncalibrated/);
    expect(outsideCalibration(ILLUSTRATIVE_PROFILE, loadExperiment('examples/three-replicas.json'))).toEqual([]);
  });

  it('never credits a change of profile to the architecture', () => {
    const experiment = loadExperiment('examples/smoke.json');
    const c = compareRuns(predict('a', experiment, illustrative()).result, predict('b', experiment, { ...illustrative(), profile_id: 'other' }).result);
    expect(c.architectureOnly).toBe(false);
    expect(c.limits.join()).toMatch(/model profiles differ/);
  });
});
