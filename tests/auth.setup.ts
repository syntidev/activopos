import { test as setup } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { SignJWT } from 'jose'
import { envValue } from './alta-helpers'
import { ensureDemoZz } from './helpers/demo-zz'

export const AUTH_FILE = path.join(__dirname, '.auth-state.json')

/**
 * Genera tests/.auth-state.json (la sesión por defecto de playwright.config.ts) sin depender de ningún usuario con clave
 * conocida: siembra el negocio propio "ZZ Demo Pruebas" (helpers/demo-zz.ts) y firma un JWT de su admin con JWT_SECRET.
 * Corre solo como proyecto "setup" antes de "chromium" (playwright.config.ts), en local y en la nube.
 */
setup('create admin auth state', async ({ baseURL }) => {
  const demo = ensureDemoZz()
  const token = await new SignJWT({ userId: demo.adminId, businessId: demo.businessId, role: 'admin', name: 'ZZ Demo Admin' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('12h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  const { hostname } = new URL(baseURL ?? 'http://localhost:3000')
  const state = {
    cookies: [{ name: 'activopos_session', value: token, domain: hostname, path: '/', expires: Math.floor(Date.now() / 1000) + 12 * 3600, httpOnly: true, secure: false, sameSite: 'Lax' as const }],
    origins: [],
  }
  fs.writeFileSync(AUTH_FILE, JSON.stringify(state, null, 2))
})
