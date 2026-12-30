// Builds once, runs the independent checks at the same time, then the browser tests, and reports each one.
// Usage: node scripts/check.mjs [--edge] [--all-browsers] [--evidence <folder>]
//   --edge          also runs the browser tests in Microsoft Edge
//   --all-browsers  runs them in Chrome, Edge, installed Firefox, and Playwright's Firefox and WebKit
//   --evidence      saves logs in that folder, for example check-logs
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const at = process.argv.indexOf('--evidence');
const evidence = at < 0 ? null : process.argv[at + 1];
if (evidence === undefined || evidence?.startsWith('--')) throw new Error('--evidence needs a folder');
// Checks of measurements that are not part of every copy of this project.
const extra = `${root}scripts/internal-checks.json`;
const checks = {
  ...(existsSync(extra) ? JSON.parse(readFileSync(extra, 'utf8')) : {}),
  contracts: 'node scripts/verify-contracts.mjs',
  notices: 'node scripts/third-party-notices.mjs --check',
  validators: 'node scripts/generate-validators.mjs --check',
  typecheck: 'npm run typecheck',
  lint: 'npm run lint',
  unit: 'npx vitest run --project unit --reporter=verbose',
  oracle: 'npx vitest run --project oracle --reporter=verbose',
  browser: 'npx playwright test',
};
// Two browsers at a time; more would overload the computer and cause false timeouts.
const groups = process.argv.includes('--all-browsers') ? ['chrome,msedge', 'moz-firefox,firefox', 'webkit']
  : [process.argv.includes('--edge') ? 'chrome,msedge' : (process.env.ARCHLAB_BROWSER ?? 'chrome')];
const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined, npm_config_loglevel: 'error' };
if (evidence !== null) {
  mkdirSync(`${root}${evidence}/logs`, { recursive: true });
  mkdirSync(`${root}${evidence}/oracle`, { recursive: true });
  env.ARCHLAB_EVIDENCE_DIR = `${evidence}/oracle`;
}

/** Evidence must not contain local paths. */
const scrub = (text) => text.replaceAll(root, '').replaceAll(root.replaceAll('\\', '/'), '').replaceAll(root.slice(0, -1), '.').replaceAll(root.slice(0, -1).replaceAll('\\', '/'), '.');

const build = spawnSync('npx vite build', { cwd: root, env, shell: true, encoding: 'utf8' });
const buildLog = `$ npx vite build\n${build.stdout}${build.stderr}\nexit code: ${build.status}\n`;
if (evidence !== null) writeFileSync(`${root}${evidence}/logs/build.log`, scrub(buildLog));
if (build.status !== 0) {
  console.log(buildLog);
  process.exit(1);
}
console.log('PASS  build');

const start = (name, extra = {}, label = name) =>
  new Promise((resolve) => {
    const command = checks[name];
    const started = Date.now();
    const child = spawn(command, { cwd: root, env: { ...env, ...extra }, shell: true });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output += chunk; });
    child.on('close', (code) => {
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`${code === 0 ? 'PASS' : 'FAIL'}  ${label}  (${seconds}s)`);
      if (evidence !== null) {
        writeFileSync(`${root}${evidence}/logs/${label.replaceAll(/[ ,]+/g, '-')}.log`, scrub(`$ ${command}\n${output}\nexit code: ${code}\n`));
      }
      resolve({ code, name: label, output });
    });
  });

// The browsers alone keep most cores busy. Sharing them would cause false timeouts, so they go last.
const quick = await Promise.all(Object.keys(checks).filter((name) => name !== 'browser').map((name) => start(name)));
const results = [...quick];
for (const browsers of groups) results.push(await start('browser', { ARCHLAB_BROWSER: browsers }, groups.length === 1 ? 'browser' : `browser ${browsers}`));
const failed = results.filter((r) => r.code !== 0);
for (const { name, output } of failed) console.log(`\n--- ${name} ---\n${output}`);
console.log(failed.length === 0 ? '\nAll checks passed.' : `\n${failed.length} check(s) failed.`);
process.exitCode = failed.length === 0 ? 0 : 1;
