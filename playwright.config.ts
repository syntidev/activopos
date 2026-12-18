import { defineConfig, devices } from '@playwright/test'
import path from 'path'
import dotenv from 'dotenv'

// Specs que importan código del servidor (tenant-isolation → getTenantPrisma, `npm run seed:demos`) leen DB_* del entorno del
// runner: mismo orden que Next (.env.local → .env, sin pisar lo ya definido). Con TEST_DB, esa es la base de la corrida.
dotenv.config({ path: path.join(__dirname, '.env.local'), quiet: true })
dotenv.config({ path: path.join(__dirname, '.env'), quiet: true })
if (process.env.TEST_DB) process.env.DB_NAME = process.env.TEST_DB

const AUTH_FILE = path.join(__dirname, 'tests', '.auth-state.json')

export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    headless: true,
    screenshot: 'only-on-failure',
    video: 'off',
    locale: 'es-VE',
    launchOptions: {
      args: ['--disable-dev-shm-usage', '--no-sandbox'],
    },
  },
  projects: [
    // auth.setup.ts siembra "ZZ Demo Pruebas" y escribe AUTH_FILE (JWT firmado, sin login por clave) antes de cada corrida.
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: AUTH_FILE,
      },
    },
  ],
})
