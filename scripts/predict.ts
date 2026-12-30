// Runs the engine headlessly in Node. Usage:
//   npm run predict -- <experiment.json> [output-prefix] [--profile <profile.json>]
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseExperiment, parseProfile, validateResult, type Validation } from '../src/domain/validate.ts';
import { predict } from '../src/engine/report.ts';

function unwrap<T>(path: string, parsed: Validation<T>): T {
  if (parsed.ok) return parsed.value;
  console.error(`${path}: invalid (${parsed.stage})\n  ${parsed.errors.join('\n  ')}`);
  process.exit(1);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { profile: { type: 'string', default: 'models/illustrative.json' } },
});
const [experimentPath, prefix] = positionals;
if (experimentPath === undefined) {
  console.error('Usage: npm run predict -- <experiment.json> [output-prefix] [--profile <profile.json>]');
  process.exit(2);
}
const experiment = unwrap(experimentPath, parseExperiment(readFileSync(experimentPath, 'utf8')));
const profile = unwrap(values.profile, parseProfile(readFileSync(values.profile, 'utf8')));

const started = performance.now();
const { result, diagnostics } = predict(`predicted-${experiment.name}`.slice(0, 120), experiment, profile, { trace: true });
const wallMs = performance.now() - started;
unwrap('generated result', validateResult(result));
if (prefix !== undefined) {
  writeFileSync(`${prefix}.result.json`, `${JSON.stringify(result, null, 2)}\n`);
  if (diagnostics !== null) {
    writeFileSync(`${prefix}.trace-summary.json`, `${JSON.stringify(diagnostics.trace_summary, null, 2)}\n`);
  }
}
console.log(JSON.stringify({ status: result.status, evaluation: result.evaluation, counts: result.counts, metrics: result.metrics, components: result.components, warnings: result.warnings, trace: diagnostics?.trace_summary, node_wall_ms: Math.round(wallMs) }, null, 1));
