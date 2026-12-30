// Records the engine's output for the examples with the illustrative profile: node scripts/record-predictions.ts
// Run it only after a deliberate change of the engine. The unit tests compare against the file it writes.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseExperiment, parseProfile, type Validation } from '../src/domain/validate.ts';
import { predict } from '../src/engine/report.ts';

function unwrap<T>(parsed: Validation<T>): T {
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.value;
}
const profile = unwrap(parseProfile(readFileSync('models/illustrative.json', 'utf8')));
const files = ['smoke', 'baseline', 'three-replicas', 'overloaded-api', '10k-modeled-users', '10k-sustained-load', 'import/synthetic-experiment'].map((n) => `examples/${n}.json`);
const records = files.map((file) => {
  const { result } = predict('golden', unwrap(parseExperiment(readFileSync(file, 'utf8'))), profile, { trace: true });
  return { file, sha256: createHash('sha256').update(JSON.stringify(result)).digest('hex'), metrics: result.metrics };
});
writeFileSync('tests/fixtures/predictions.json', `${JSON.stringify(records, null, 2)}\n`);
console.log(`${records.length} predictions recorded`);
