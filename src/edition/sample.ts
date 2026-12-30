import experiment from '../../examples/import/synthetic-experiment.json?raw';

/** The example that matches the synthetic report in examples/import, whose numbers are invented. */
export const SAMPLE = {
  description: 'Matches the synthetic sample report, which shows the file format. ArchLab never compares with invented numbers.',
  experiment,
} as const;
