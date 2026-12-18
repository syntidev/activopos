import { createHash, createHmac } from 'crypto'
import { KREDIX_PREFIJO, kredixEnv } from './config'

/**
 * Cliente HTTP firmado hacia Kredix (contrato v1). Solo servidor: el secreto nunca sale de aquí.
 * Firma: hex(HMAC_SHA256(secret, timestamp + "\n" + METHOD + "\n" + path_con_query + "\n" + sha256_hex(body))).
 * path_con_query = ruta COMPLETA que recibe Kredix, con el prefijo /api/activopos/v1 y la query (lo que Laravel da en getRequestUri()).
 */

export const KREDIX_TIMEOUT_MS = 8000

export type KredixRespuesta =
  | { ok: true; status: number; data: unknown }
  | { ok: false; status: number; data: unknown; error: string; mensaje: string; red: boolean }

export function firmarKredix(secret: string, timestamp: string, method: string, pathConQuery: string, body: string): string {
  const bodyHash = createHash('sha256').update(body).digest('hex')
  return createHmac('sha256', secret).update(`${timestamp}\n${method}\n${pathConQuery}\n${bodyHash}`).digest('hex')
}

function texto(v: unknown, clave: string): string | null {
  return typeof v === 'object' && v !== null && typeof (v as Record<string, unknown>)[clave] === 'string'
    ? (v as Record<string, string>)[clave] : null
}

/** `ruta` sin prefijo, p. ej. '/clientes/buscar?q=ana'. Nunca lanza: devuelve ok=false con red=true si no hubo respuesta. */
export async function kredixFetch(businessId: number, method: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<KredixRespuesta> {
  const env = kredixEnv()
  if (!env) return { ok: false, status: 0, data: null, error: 'sin_conectar', mensaje: 'Kredix no está conectado en este servidor.', red: true }
  const path = `${KREDIX_PREFIJO}${ruta}`
  const body = cuerpo === undefined ? '' : JSON.stringify(cuerpo)
  const ts = String(Math.floor(Date.now() / 1000))
  try {
    const res = await fetch(`${env.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json',
        'X-AP-Business': String(businessId), 'X-AP-Timestamp': ts,
        'X-AP-Signature': firmarKredix(env.secret, ts, method, path, body),
      },
      body: method === 'GET' ? undefined : body,
      signal: AbortSignal.timeout(KREDIX_TIMEOUT_MS),
      cache: 'no-store',
    })
    const data: unknown = await res.json().catch(() => null)
    if (res.ok) return { ok: true, status: res.status, data }
    return {
      ok: false, status: res.status, data, red: res.status >= 500,
      error: texto(data, 'error') ?? `http_${res.status}`,
      mensaje: texto(data, 'mensaje') ?? `Kredix respondió ${res.status}.`,
    }
  } catch (e) {
    const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    return { ok: false, status: 0, data: null, red: true, error: timeout ? 'timeout' : 'red', mensaje: timeout ? 'Kredix no respondió a tiempo.' : 'No se pudo conectar con Kredix.' }
  }
}
