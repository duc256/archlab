import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { edges, expect, run, test } from './support.ts';

const files = readdirSync('dist', { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join('dist', f)).isFile());
const types: Readonly<Record<string, string>> = { html: 'text/html', js: 'text/javascript', css: 'text/css' };

test('the built files work from a subfolder of a plain file server', async ({ app: page }) => {
  const byPath = new Map(files.map((f) => [`/some/folder/${f.replaceAll('\\', '/')}`, f]));
  const server = createServer((request, response) => {
    const path = request.url?.endsWith('/') === true ? `${request.url}index.html` : (request.url ?? '');
    const file = byPath.get(path);
    if (file === undefined) response.writeHead(404).end();
    else response.writeHead(200, { 'content-type': types[file.split('.').at(-1) ?? ''] ?? 'application/octet-stream' }).end(readFileSync(join('dist', file)));
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/some/folder/`);
    await expect(edges(page)).toHaveCount(3);
    await run(page);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('the built files contain no measurement, commit or local path beyond what a bundled profile cites', () => {
  const cited = readdirSync('models').map((f) => readFileSync(join('models', f), 'utf8')).join('\n');
  expect(files.length).toBeGreaterThan(2);
  for (const file of files) {
    // A library's license may link to its own public repository.
    const text = readFileSync(join('dist', file), 'utf8').replaceAll(/https:\/\/github\.com\/[\w./-]+\/[0-9a-f]{40}/g, '');
    for (const mark of text.match(/\b\d{8}t\d{6}z-[0-9a-f]{8}\b|\b[0-9a-f]{40}\b/g) ?? []) expect(cited, file).toContain(mark);
    expect(text, file).not.toMatch(/[A-Z]:[\\/]+Users|\/(home|Users)\/\w/i);
    expect(text, file).not.toMatch(/(src|href)="https?:/);
  }
});
