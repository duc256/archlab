import { parseExperiment, parseProfile, type Validation } from '../domain/validate.ts';
import type { Experiment, ModelProfile } from '../domain/types.ts';
import { SAMPLE } from '../edition/sample.ts';
// Raw text keeps the bundled inputs byte-identical to the files in examples/ and models/.
import tenThousand from '../../examples/10k-modeled-users.json?raw';
import sustained from '../../examples/10k-sustained-load.json?raw';
import baseline from '../../examples/baseline.json?raw';
import overloaded from '../../examples/overloaded-api.json?raw';
import smoke from '../../examples/smoke.json?raw';
import threeReplicas from '../../examples/three-replicas.json?raw';
import illustrative from '../../models/illustrative.json?raw';

function unwrap<T>(parsed: Validation<T>): T {
  if (!parsed.ok) throw new Error(`Bundled input is invalid: ${parsed.errors.join('; ')}`);
  return parsed.value;
}

export interface Preset {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly experiment: Experiment;
}

const preset = (id: string, title: string, description: string, text: string): Preset => ({
  id, title, description, experiment: unwrap(parseExperiment(text)),
});

/** The example the guide uses: one small API replica that cannot keep up. */
export const GUIDED_PRESET = preset(
  'overloaded', 'Overloaded API',
  '230 users and one small replica that cannot keep up. Good for finding a bottleneck and fixing it.', overloaded,
);

export const INTRO_PRESETS: readonly Preset[] = [
  GUIDED_PRESET,
  preset('smoke', 'First look', '4 users and one replica. Quick to run and easy to follow in the replay.', smoke),
  preset('baseline', 'Baseline', '100 users and one replica. The starting point for comparisons.', baseline),
  preset(
    'three-replicas', 'Three replicas',
    'The baseline workload with three replicas. Compare it with the baseline to see whether they help.', threeReplicas,
  ),
];

export const LOAD_PRESETS: readonly Preset[] = [
  preset(
    '10k', 'Flash crowd: 10,000 users',
    'Everyone arrives at the same instant with a 2 s timeout. The simulation completes, but every request times out.',
    tenThousand,
  ),
  preset(
    '10k-sustained', 'Sustained load: 10,000 users',
    'A 30 s timeout and a 120 s window. The simulation completes and requests succeed, but slowly: the latency requirement is not met.',
    sustained,
  ),
  preset('sample', 'Inputs of the sample measurement', SAMPLE.description, SAMPLE.experiment),
];

/** The default for every new scenario. */
export const ILLUSTRATIVE_PROFILE: ModelProfile = unwrap(parseProfile(illustrative));
