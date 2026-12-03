import { defineConfig } from '@playwright/test'

// Tests de navegador (E2E). Levantan un servidor con base temporal en el puerto 3199.
// Local: `npm run e2e` (la primera vez: `npx playwright install chromium`, o PW_CHROME=/ruta/a/chrome para usar uno instalado).
const db = `${process.env.RUNNER_TEMP ?? '/tmp'}/vtt-e2e-${Date.now()}.sqlite`
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:3199',
    viewport: { width: 1400, height: 900 },
    trace: 'retain-on-failure',
    launchOptions: process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME, args: ['--no-sandbox'] } : {}
  },
  webServer: {
    command: 'npx tsx apps/server/src/main.ts',
    url: 'http://127.0.0.1:3199/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
    env: { PORT: '3199', HOST: '127.0.0.1', VTT_DB: db, VTT_BACKUPS: '0', VTT_RATE_LIMIT: '0' }
  }
})
