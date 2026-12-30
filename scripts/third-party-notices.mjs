// Writes the license notices of every library that can end up in the site, from the installed packages.
// Usage: npm run notices   (add -- --check to only compare)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const OUT = `${root}THIRD-PARTY-NOTICES.txt`;
const ALLOWED = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0'];
const MIT = readFileSync(`${root}LICENSE`, 'utf8').split('\n').slice(4).join('\n').trim();
/** Packages that state a license but do not include its text. */
const HOLDERS = { 'react-compiler-runtime': 'Copyright (c) Meta Platforms, Inc. and affiliates.' };

const { packages } = JSON.parse(readFileSync(`${root}package-lock.json`, 'utf8'));
const libraries = Object.entries(packages).filter(([path, p]) => path !== '' && !p.dev && !p.devOptional && !p.optional).map(([path]) => path);
// Vite adds a few lines of its own to the built page.
libraries.push('node_modules/vite');
const sections = libraries.toSorted().map((path) => {
  const pkg = JSON.parse(readFileSync(`${root}${path}/package.json`, 'utf8'));
  if (!ALLOWED.includes(pkg.license)) throw new Error(`${pkg.name}: license "${pkg.license}" needs a review`);
  const file = readdirSync(`${root}${path}`).find((f) => /^licen[cs]e(\.|$)/i.test(f));
  let text = file === undefined ? null : readFileSync(`${root}${path}/${file}`, 'utf8').replaceAll('\r\n', '\n').trim();
  // The rest of Vite's file covers what is bundled in the tool itself, which is not in the site.
  if (pkg.name === 'vite' && text !== null) text = text.split('\n# Licenses of bundled dependencies')[0].trim();
  if (text === null) {
    if (pkg.license !== 'MIT' || HOLDERS[pkg.name] === undefined) throw new Error(`${pkg.name} has no license text`);
    text = `MIT License (the package states it without the text)\n\n${HOLDERS[pkg.name]}\n\n${MIT}`;
  }
  return `${'='.repeat(78)}\n${pkg.name} ${pkg.version} (${pkg.license})\n${'='.repeat(78)}\n\n${text}\n`;
});
const notices = `Third-party notices for ArchLab

These libraries are part of the built site, or can be. The source code of ArchLab does not include them,
except that src/domain/generated/validators.js was written by Ajv, which is listed below. Tools used only
to build and test ArchLab are named in package.json and are not part of the site.

${sections.join('\n')}`;
if (process.argv.includes('--check')) {
  if (!existsSync(OUT) || readFileSync(OUT, 'utf8') !== notices) {
    console.error('THIRD-PARTY-NOTICES.txt does not match the installed packages. Run: npm run notices');
    process.exit(1);
  }
  console.log(`Notices of ${sections.length} packages are up to date`);
} else {
  writeFileSync(OUT, notices);
  console.log(`${sections.length} packages written`);
}
