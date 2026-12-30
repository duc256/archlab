// Compares every shared contract file with the hashes recorded at kickoff.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const lines = (path) => readFileSync(new URL(path, root), 'utf8').split(/\r?\n/).filter(Boolean);
const manifest = lines('scripts/shared-contract-sha256.txt');
// The project's own copy of the kickoff record, where there is one, must say the same.
const kickoff = 'context/shared-contract-sha256.txt';
if (existsSync(new URL(kickoff, root)) && lines(kickoff).join() !== manifest.join()) throw new Error(`the hash lists in scripts/ and ${kickoff} differ`);
let bad = 0;
let total = 0;
for (const line of manifest) {
  const [expected, path] = line.split(/\s+/);
  const actual = createHash('sha256').update(readFileSync(new URL(path, root))).digest('hex');
  total += 1;
  if (actual !== expected) bad += 1;
  console.log(`${actual === expected ? 'OK      ' : 'MISMATCH'} ${actual}  ${path}`);
}
console.log(`${total - bad}/${total} shared contract files match`);
if (bad > 0 || total !== 8) process.exit(1);
