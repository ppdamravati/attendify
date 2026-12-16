import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

function resolveLocalBrowserExecutable(): string | undefined {
  const localAppData = process.env.LOCALAPPDATA ?? '';
  const candidates = [
    path.join(localAppData, 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    launchOptions: {
      executablePath: resolveLocalBrowserExecutable(),
    },
  },
  webServer: {
    command: 'npx vite --host 127.0.0.1 --port 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
