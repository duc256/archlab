import type { Experiment, ModelProfile } from '../domain/types.ts';
import { describeProfile, outsideCalibration, suppliedProfile } from './profiles.ts';

/** What a profile is, where its values come from and which measurements it cites. */
export function ProfileProvenance({ profile }: { readonly profile: ModelProfile }) {
  const sources = suppliedProfile(profile)?.sources ?? [];
  return (
    <div className="provenance" data-testid="provenance">
      <ul className="notice">{describeProfile(profile).status.map((text) => <li key={text}>{text}</li>)}</ul>
      {sources.length > 0 && (
        <dl>
          {sources.map(([what, source]) => <div key={what}><dt>{what}</dt><dd>{source}</dd></div>)}
        </dl>
      )}
      {profile.calibration_refs.length > 0 && (
        <details>
          <summary>Calibration sources ({profile.calibration_refs.length})</summary>
          <ul>{profile.calibration_refs.map((ref) => <li key={ref}>{ref}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

export function CalibrationScope({ profile, experiment }: { readonly profile: ModelProfile; readonly experiment: Experiment }) {
  const outside = outsideCalibration(profile, experiment);
  if (outside.length === 0) return null;
  return (
    <p className="notice" data-testid="scope">
      <strong>Outside the calibrated conditions.</strong> This scenario has {outside.join('; ')}. Treat the prediction as an extrapolation.
    </p>
  );
}
