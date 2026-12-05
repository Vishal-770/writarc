import { defineConfig } from '@playwright/test';
import fs from 'node:fs';

const chromePath = process.env.PLAYWRIGHT_CHROME_PATH || '/usr/bin/google-chrome';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000',
    headless: true,
    launchOptions: fs.existsSync(chromePath) ? { executablePath: chromePath } : undefined,
  },
});
