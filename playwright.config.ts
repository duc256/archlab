import { defineConfig } from '@playwright/test';

/**
 * Browsers to test, separated by commas. chrome (default), msedge and moz-firefox are the installed ones, each used with
 * a temporary profile, so nothing is downloaded. firefox and webkit are Playwright's own builds: run `npx playwright install firefox webkit` once. WebKit is not Safari.
 */
const browsers = (process.env['ARCHLAB_BROWSER'] ?? 'chrome').split(',');

const use = (name: string) => {
  if (name === 'firefox' || name === 'webkit') return { browserName: name } as const;
  return name === 'moz-firefox' ? { browserName: 'firefox', channel: name } as const : { channel: name };
};

/** Set ARCHLAB_PORT to test two copies at the same time. */
const port = process.env['ARCHLAB_PORT'] ?? '4173';

/** Set ARCHLAB_DIST to test a build in another folder. */
const dist = process.env['ARCHLAB_DIST'] === undefined ? '' : `--outDir "${process.env['ARCHLAB_DIST']}"`;

/** Tests the existing production build; run `npm run build` first. */
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/browser/*.spec.ts',
  fullyParallel: true,
  workers: 4 * browsers.length,
  timeout: 45_000,
  reporter: [['list']],
  projects: browsers.map((name) => ({
    name,
    use: use(name),
    // Playwright cannot yet enter text with fill(), drop, or emulate touch in an installed Firefox. These files do without.
    ...(name === 'moz-firefox' ? { testMatch: /(workflow|integration|evidence|static)\.spec\.ts/ } : {}),
  })),
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure' },
  webServer: {
    command: `npx vite preview ${dist} --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
