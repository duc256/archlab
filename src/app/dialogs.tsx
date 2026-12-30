import { useId, useMemo, useState } from 'react';
import type { Experiment, ModelProfile } from '../domain/types.ts';
import { ENGINE_VERSION } from '../engine/report.ts';
import { parseExperiment, parseProfile } from '../domain/validate.ts';
import { Modal } from './controls.tsx';
import { toJson } from './format.ts';
import { INTRO_PRESETS, LOAD_PRESETS, type Preset } from './presets.ts';
import { APP_VERSION } from './version.ts';

export function AboutDialog({ onClose }: { readonly onClose: () => void }) {
  return (
    <Modal title="About ArchLab" onClose={onClose}>
      <dl className="facts about" data-testid="about">
        <div><dt>Version</dt><dd>{APP_VERSION}</dd></div>
        <div><dt>Engine</dt><dd>{ENGINE_VERSION}. It has its own version, which changes only when results can change.</dd></div>
        <div><dt>Purpose</dt><dd>Shows how a small web system queues under stated assumptions. It does not forecast production performance.</dd></div>
        <div><dt>Your data</dt><dd>Nothing is uploaded. Work is saved in this browser, where other pages at the same web address could also read it.</dd></div>
        <div>
          <dt>License</dt>
          <dd>
            MIT. {import.meta.env.PROD && (
              <>
                <a href="./LICENSE.txt" target="_blank" rel="noreferrer">Read the license</a> or the{' '}
                <a href="./THIRD-PARTY-NOTICES.txt" target="_blank" rel="noreferrer">notices of the libraries used</a>.
              </>
            )}
          </dd>
        </div>
      </dl>
    </Modal>
  );
}

export function ExamplesDialog({ onPick, onClose }: { readonly onPick: (preset: Preset) => void; readonly onClose: () => void }) {
  const group = (title: string, presets: readonly Preset[]) => (
    <>
      <h3>{title}</h3>
      <ul className="examples">
        {presets.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => { onPick(p); }}>
              <strong>{p.title}</strong>
              <span>{p.description}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
  return (
    <Modal title="New from example" onClose={onClose}>
      <p>Adds a new scenario. Your other scenarios stay as they are.</p>
      {group('Start here', INTRO_PRESETS)}
      {group('Heavy load and measurement', LOAD_PRESETS)}
    </Modal>
  );
}

interface JsonDialogProps {
  readonly experiment: Experiment;
  readonly profile: ModelProfile;
  readonly onApply: (experiment: Experiment, profile: ModelProfile) => void;
  readonly onClose: () => void;
}

export function JsonDialog({ experiment, profile, onApply, onClose }: JsonDialogProps) {
  const [experimentText, setExperimentText] = useState(() => toJson(experiment));
  const [profileText, setProfileText] = useState(() => toJson(profile));
  const parsedExperiment = useMemo(() => parseExperiment(experimentText), [experimentText]);
  const parsedProfile = useMemo(() => parseProfile(profileText), [profileText]);
  return (
    <Modal title="Edit as JSON" onClose={onClose}>
      <div className="json-editors">
        <JsonField label="Experiment" text={experimentText} errors={parsedExperiment.ok ? [] : parsedExperiment.errors} onChange={setExperimentText} />
        <JsonField label="Model profile" text={profileText} errors={parsedProfile.ok ? [] : parsedProfile.errors} onChange={setProfileText} />
      </div>
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>Cancel</button>
        <button
          type="button"
          className="primary"
          disabled={!parsedExperiment.ok || !parsedProfile.ok}
          onClick={() => {
            if (parsedExperiment.ok && parsedProfile.ok) onApply(parsedExperiment.value, parsedProfile.value);
          }}
        >
          Apply
        </button>
      </div>
    </Modal>
  );
}

interface JsonFieldProps {
  readonly label: string;
  readonly text: string;
  readonly errors: readonly string[];
  readonly onChange: (text: string) => void;
}

function JsonField({ label, text, errors, onChange }: JsonFieldProps) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id} value={text} spellCheck={false} aria-invalid={errors.length > 0} aria-describedby={`${id}-errors`}
        onChange={(e) => { onChange(e.target.value); }}
      />
      <div id={`${id}-errors`} role="alert" className="error" data-testid="json-errors">
        {errors.map((e) => <p key={e}>{e}</p>)}
      </div>
    </div>
  );
}
