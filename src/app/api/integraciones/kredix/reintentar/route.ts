import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { kredixCronSecret } from '@/lib/kredix/config'
import { procesarPendientes } from '@/lib/kredix/outbox'

/**
 * Cron de reintentos (scripts/kredix-reintentos.sh). Sin sesión: lo autoriza KREDIX_CRON_SECRET en `Authorization: Bearer …`
 * (comparación en tiempo constante). Sin el secreto configurado responde 503 y no hace nada.
 */
export async function POST(req: NextRequest) {
  const secreto = kredixCronSecret()
  if (!secreto) return NextResponse.json({ error: 'KREDIX_CRON_SECRET no configurado' }, { status: 503 })
  const dado = Buffer.from((req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''))
  const esperado = Buffer.from(secreto)
  if (dado.length !== esperado.length || !timingSafeEqual(dado, esperado)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  return NextResponse.json({ ok: true, ...(await procesarPendientes()) })
}
