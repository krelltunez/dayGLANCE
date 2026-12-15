// Layout geometry harness: the app in a real browser, measured. See
// test/layout/README.md. Run with `npm run test:layout`.
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.LAYOUT_PORT || 5199);
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig({
  testDir: '.',
  // Not *.test.js: vitest collects those, and these need a browser.
  testMatch: '**/*.layout.js',
  outputDir: fileURLToPath(new URL('./.results', import.meta.url)),
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  timeout: 240_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    colorScheme: 'dark',
    timezoneId: 'America/Denver',
    trace: 'off',
    // A browser already on the machine (CHROME_PATH), else Playwright's own.
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    cwd: ROOT,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
