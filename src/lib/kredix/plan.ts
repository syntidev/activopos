import { KREDIX_CUOTAS_MAX, type KredixCuota, type KredixFrecuencia } from '@/types/kredix'

/**
 * «Financiar con plan» (adenda v1.2 del contrato). Sin dependencias: lo usan el cobro (vista previa) y el servidor.
 * Es SOLO una vista previa: Kredix genera las cuotas de verdad al recibir la venta (RegistrarCompra::crearPlanFinanciamiento)
 * con este mismo cálculo, y su respuesta (`plan.cuotas`) es la que se imprime en el recibo cuando ya llegó.
 */

/** Días entre cuotas por frecuencia (Kredix RegistrarCompra::DIAS_POR_FRECUENCIA). */
export const DIAS_POR_FRECUENCIA: Record<KredixFrecuencia, number> = { semanal: 7, quincenal: 15, mensual: 30 }

/**
 * Reparto del monto financiado en N cuotas, idéntico a Kredix PlanFinanciamiento::repartirCuotas:
 * cada cuota = piso a centavos de monto/N y la última absorbe el residuo (Σ cuotas = monto exacto).
 */
export function repartirCuotas(montoAFinanciar: number, numeroCuotas: number): number[] {
  const n = Math.max(1, Math.floor(numeroCuotas))
  const base = Math.floor((montoAFinanciar / n) * 100) / 100
  let acumulado = 0
  const montos: number[] = []
  for (let numero = 1; numero <= n; numero++) {
    const monto = numero === n ? Math.round((montoAFinanciar - acumulado) * 100) / 100 : base
    acumulado += monto
    montos.push(monto)
  }
  return montos
}

/** YYYY-MM-DD + días (calendario puro, sin zona: la fecha ya es la del negocio). */
export function sumarDias(fecha: string, dias: number): string {
  const [y, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10)
}

/** Cuotas de la vista previa: monto (repartirCuotas) y vencimiento = fecha de la venta + días × número (como Kredix). */
export function cuotasPlan(montoAFinanciar: number, numeroCuotas: number, frecuencia: KredixFrecuencia, fecha: string): KredixCuota[] {
  const dias = DIAS_POR_FRECUENCIA[frecuencia] ?? 30
  return repartirCuotas(montoAFinanciar, numeroCuotas).map((monto_usd, i) => ({ numero: i + 1, monto_usd, vence: sumarDias(fecha, dias * (i + 1)) }))
}

/** Tope de cuotas: el de Kredix (`GET /reglas-credito` → plan.cuotas_max) dentro de 1–36; 36 si no vino. */
export function cuotasMax(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : KREDIX_CUOTAS_MAX
  return Math.min(KREDIX_CUOTAS_MAX, Math.max(1, n))
}

function obj(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

/** Plan pedido en el payload de un envío (lo que se mandó a Kredix). null = sin plan. */
export function planDelPayload(payload: unknown): { numero_cuotas: number; porcentaje_mora: number } | null {
  const p = obj(obj(payload).plan)
  const n = Number(p.numero_cuotas)
  if (!Number.isInteger(n) || n < 1) return null
  return { numero_cuotas: n, porcentaje_mora: Number(p.porcentaje_mora) || 0 }
}

/** Cuotas que devolvió Kredix (`respuesta.plan.cuotas`). null si aún no respondió o no las trae. */
export function cuotasDeRespuesta(respuesta: unknown): KredixCuota[] | null {
  const lista = obj(obj(respuesta).plan).cuotas
  if (!Array.isArray(lista) || lista.length === 0) return null
  const cuotas = lista.map(c => {
    const x = obj(c)
    const numero = Number(x.numero), monto = Number(x.monto_usd)
    const vence = typeof x.vence === 'string' ? x.vence.slice(0, 10) : ''
    return Number.isInteger(numero) && Number.isFinite(monto) && /^\d{4}-\d{2}-\d{2}$/.test(vence) ? { numero, monto_usd: monto, vence } : null
  })
  return cuotas.every((c): c is KredixCuota => c !== null) ? cuotas as KredixCuota[] : null
}

/** «Financiado por Kredix · 6 cuotas» (recibo HTML, térmico, comprobante y ficha). */
export const textoFinanciado = (cuotas: number | null | undefined): string =>
  cuotas ? `Financiado por Kredix · ${cuotas} cuota${cuotas === 1 ? '' : 's'}` : 'Financiado por Kredix'

/** DD/MM/AAAA de un YYYY-MM-DD (sin zona). */
export const fechaCorta = (f: string): string => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`
