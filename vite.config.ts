import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { ENGINE_VERSION } from './src/engine/report.ts';

/** Production pages may not contact any server or evaluate strings as code. */
const contentSecurityPolicy: Plugin = {
  name: 'archlab-csp',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      injectTo: 'head-prepend',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content:
          "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  ],
};

/** Everything that determines the built site, apart from the installed packages, which the lock file fixes. */
const INPUTS = ['LICENSE', 'THIRD-PARTY-NOTICES.txt', 'contracts', 'examples', 'index.html', 'models', 'package-lock.json', 'package.json', 'src', 'vite.config.ts'];

/** SHA-256 over one line per file, sorted by path: "<sha256 of the file>  <path>\n". */
function sourceFingerprint(): { files: number; sha256: string } {
  const files = INPUTS.flatMap((path) => statSync(path).isFile() ? [path]
    : readdirSync(path, { recursive: true, encoding: 'utf8' }).map((f) => `${path}/${f.replaceAll('\\', '/')}`).filter((f) => statSync(f).isFile()));
  const lines = files.sort().map((f) => `${createHash('sha256').update(readFileSync(f)).digest('hex')}  ${f}\n`);
  return { files: files.length, sha256: createHash('sha256').update(lines.join('')).digest('hex') };
}

/** Adds the licenses, and a file that says which version and source the site was built from. */
const buildRecords: Plugin = {
  name: 'archlab-build-records',
  apply: 'build',
  generateBundle() {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    const { files, sha256 } = sourceFingerprint();
    const info = { name: 'archlab', version, engine_version: ENGINE_VERSION, source_fingerprint: `sha256:${sha256}`, source_files: files };
    this.emitFile({ type: 'asset', fileName: 'build-info.json', source: `${JSON.stringify(info, null, 2)}\n` });
    this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source: readFileSync('LICENSE') });
    this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt', source: readFileSync('THIRD-PARTY-NOTICES.txt') });
  },
};

export default defineConfig({
  base: './',
  plugins: [react(), contentSecurityPolicy, buildRecords],
  worker: { format: 'es' },
  build: { target: 'es2023' },
});
