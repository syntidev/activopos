import { businessHour } from '@/lib/business-day'
import type { ApiPOSProduct } from '@/lib/pos-products'
import type { RitualDTO, ServicioContexto, TipoSugerencia } from '@/types/servicio'
import { MOMENTO_PRIORIDAD, franjaDeHora } from './momentos'
import type { Momento } from './momentos'
import { mejorPar } from './pares'
import type { Trato } from './asistente'

/**
 * Motor de tips de servicio (el asistente). Puro y sin red: recibe el estado de las cuentas abiertas y una memoria, y devuelve
 * a lo sumo UNA tarjeta. Las reglas son declarativas ({ id, momento, texto, prioridad, cooldown }) y salen de los rituales
 * del dueño más un tip del sistema (mesa quieta). Corre en el cliente (/mesero y Modo Caja); nunca bloquea nada.
 *
 * Topes: 1 tarjeta visible a la vez (la elige quien llama: no pide otra mientras haya una), máx. N por cuenta
 * (ajustes.max_por_cuenta) y cooldown por regla (la misma regla no vuelve a salir, en ninguna cuenta, antes de su espera).
 * Cada regla sale una sola vez por cuenta.
 */

/** Estado de una cuenta tal como lo ve el motor (lo arma la pantalla desde sus cuentas). */
export interface CuentaServicio {
  id:         string
  etiqueta:   string
  /** ISO de apertura (null = desconocida: el momento "abrir" no aplica). */
  creada:     string | null
  /** Ids de producto de las líneas. */
  productos:  number[]
  /** Firma del contenido: cuando cambia, la cuenta "se movió". */
  firma:      string
  pideCuenta: boolean
  /** Última marcha conocida (ms). null = no se ha marchado (o no se sabe en esta pantalla). */
  marchadaAt: number | null
  /** Solo pedidos web (pantalla Pedidos): la etapa del pedido. Ausente en mesas y tickets. */
  etapa?:     'nuevo' | 'listo' | 'despachado'
}

export interface Regla {
  id:         string
  ritualId:   number | null
  momento:    Momento
  texto:      string
  prioridad:  number
  cooldownMs: number
}

export interface Tip {
  /** cuenta:regla — identifica la tarjeta. */
  clave:      string
  cuentaId:   string
  etiqueta:   string
  regla:      Regla
  /** Línea de contexto en la voz del asistente ("Mesa 3 lleva 6 min con su pedido."). */
  contexto:   string
  /** Qué decirle al equipo cuando la regla lo arma con datos ("Ofrece Papas"); sin él, el texto de la regla. */
  texto?:     string
  /** Producto real para "Agregar" (plato fuerte sin postre/bebida, o "Combina con…" con su producto de origen). */
  sugerencia: { tipo: TipoSugerencia; producto: ApiPOSProduct; origenId: number | null } | null
}

export interface MemoriaCuenta {
  /** Primera vez que esta pantalla vio la cuenta, y último cambio de su contenido (ms). */
  vista:     number
  cambio:    number
  firma:     string
  /** Tarjetas mostradas en esta cuenta (para el tope). */
  mostrados: number
  /** Reglas ya mostradas o resueltas en esta cuenta (no vuelven). */
  hechas:    string[]
}

export interface MemoriaMotor {
  cuentas:        Record<string, MemoriaCuenta>
  /** Última vez que salió cada regla, en cualquier cuenta (cooldown). */
  ultimaPorRegla: Record<string, number>
  /** Cuentas cobradas que todavía pueden dar su tarjeta de despedida (salen de aquí al mostrarse o a los 10 min). */
  cobradas:       Array<{ id: string; etiqueta: string; at: number }>
}

export const memoriaVacia = (): MemoriaMotor => ({ cuentas: {}, ultimaPorRegla: {}, cobradas: [] })

/** Cooldown por regla: 45 s entre dos apariciones de la misma regla; la mesa quieta, 10 min. */
export const COOLDOWN_MS = 45_000
const COOLDOWN_QUIETA_MS = 10 * 60_000
/** "Al abrir": la mesa se abrió hace 10 min o menos. */
const ABRIR_VENTANA_MS = 10 * 60_000
/** La despedida de una cuenta cobrada vale 10 min. */
const COBRADA_VENTANA_MS = 10 * 60_000
/** La cuenta abierta en pantalla gana un poco de prioridad sobre las demás. */
const BONO_ABIERTA = 5

export const ID_QUIETA = 'sistema:quieta'
/** Textos de los tips del sistema en cada trato del asistente (tú / usted). */
const TEXTO_QUIETA: Record<Trato, string> = { tu: 'Pasa por la mesa por si quieren algo más', usted: 'Pase por la mesa por si desean algo más' }
export const ID_COMBINA = 'sistema:combina'
const TEXTO_COMBINA = 'Combina con…'

/**
 * Reglas declarativas del negocio: cada ritual activo es una regla; más los tips del sistema "mesa quieta" y, con la venta
 * sugerida encendida, "Combina con…" (si el dueño no escribió su propio ritual para ese momento).
 * `quieta = false`: la pantalla no tiene mesas (POS clásico de tienda, Pedidos) y la "mesa quieta" del sistema no aplica.
 * `trato`: el del asistente elegido; solo cambia los textos del sistema (los rituales llegan ya en su texto final).
 */
export function reglasDe(rituales: RitualDTO[], combina = false, quieta = true, trato: Trato = 'tu'): Regla[] {
  const delDueno = rituales.filter(r => r.activo).map(r => ({
    id: `r:${r.id}`, ritualId: r.id, momento: r.momento, texto: r.texto,
    // Dentro del mismo momento manda el orden del dueño (el primero de la lista, primero).
    prioridad: MOMENTO_PRIORIDAD[r.momento] - Math.min(r.orden, 9) / 10,
    cooldownMs: r.momento === 'quieta' ? COOLDOWN_QUIETA_MS : COOLDOWN_MS,
  }))
  const sistema: Regla[] = []
  if (quieta && !delDueno.some(r => r.momento === 'quieta')) sistema.push({
    id: ID_QUIETA, ritualId: null, momento: 'quieta', texto: TEXTO_QUIETA[trato], prioridad: MOMENTO_PRIORIDAD.quieta, cooldownMs: COOLDOWN_QUIETA_MS,
  })
  if (combina && !delDueno.some(r => r.momento === 'combina')) sistema.push({
    id: ID_COMBINA, ritualId: null, momento: 'combina', texto: TEXTO_COMBINA, prioridad: MOMENTO_PRIORIDAD.combina, cooldownMs: COOLDOWN_MS,
  })
  return [...delDueno, ...sistema]
}

const minutos = (ms: number): number => Math.max(1, Math.floor(ms / 60_000))

interface Cumple { contexto: string; sugerencia: Tip['sugerencia']; texto?: string }

/** ¿La regla aplica a esta cuenta ahora? Devuelve la línea de contexto (y la sugerencia) o null. */
function evaluarRegla(regla: Regla, c: CuentaServicio, mem: MemoriaCuenta, ctx: ServicioContexto, ahora: number): Cumple | null {
  const e = c.etiqueta
  const conPlatos = c.productos.length > 0
  const desdeMarcha = c.marchadaAt !== null ? ahora - c.marchadaAt : null
  const chequeoMs = ctx.ajustes.chequeo_min * 60_000
  switch (regla.momento) {
    case 'abrir': {
      const creada = c.creada ? Date.parse(c.creada) : NaN
      return Number.isFinite(creada) && ahora - creada <= ABRIR_VENTANA_MS && c.marchadaAt === null
        ? { contexto: `${e} acaba de abrir.`, sugerencia: null } : null
    }
    case 'primer_plato':
      return conPlatos && c.marchadaAt === null ? { contexto: `${e} ya pidió.`, sugerencia: null } : null
    case 'marchar':
      return desdeMarcha !== null ? { contexto: `${e} ya marchó a cocina.`, sugerencia: null } : null
    case 'chequeo':
      return desdeMarcha !== null && desdeMarcha >= chequeoMs
        ? { contexto: `${e} lleva ${minutos(desdeMarcha)} min con su pedido.`, sugerencia: null } : null
    case 'plato_fuerte': {
      if (desdeMarcha === null || desdeMarcha < chequeoMs) return null
      const tipos = c.productos.map(id => ctx.tipos[String(id)])
      if (!tipos.includes('fuerte')) return null
      if (!tipos.includes('postre')) {
        const p = ctx.sugerencias.postre[0]
        return { contexto: `${e} comió plato fuerte y no ha pedido postre.`, sugerencia: p ? { tipo: 'postre', producto: p, origenId: null } : null }
      }
      if (!tipos.includes('bebida')) {
        const p = ctx.sugerencias.bebida[0]
        return { contexto: `${e} no tiene nada de tomar.`, sugerencia: p ? { tipo: 'bebida', producto: p, origenId: null } : null }
      }
      return null
    }
    case 'combina': {
      // Pares reales de la franja horaria de AHORA (respaldo: todo el día). Nunca un producto que no se pueda agregar ya.
      if (!ctx.combina.activo || !conPlatos || c.pideCuenta) return null
      const franja = franjaDeHora(businessHour(new Date(ahora)))
      const m = mejorPar(ctx.combina.pares, franja, c.productos, id => !!ctx.combina.productos[String(id)])
      if (!m) return null
      const producto = ctx.combina.productos[String(m.par.id)]
      const origen = ctx.combina.nombres[String(m.origen)] ?? 'eso'
      return {
        contexto:   `${e} pidió ${origen}: el ${Math.round(m.par.confianza * 100)} % de quienes lo piden también lleva ${producto.name}.`,
        texto:      regla.ritualId === null ? `${ctx.asistente.trato === 'usted' ? 'Ofrezca' : 'Ofrece'} ${producto.name}` : undefined,
        sugerencia: { tipo: 'combina', producto, origenId: m.origen },
      }
    }
    case 'pedir_cuenta':
      return c.pideCuenta ? { contexto: `${e} pidió la cuenta.`, sugerencia: null } : null
    case 'quieta': {
      const quieta = ahora - mem.cambio
      return conPlatos && !c.pideCuenta && quieta >= ctx.ajustes.quieta_min * 60_000
        ? { contexto: `${e} lleva ${minutos(quieta)} min sin movimiento.`, sugerencia: null } : null
    }
    case 'cobrada':
      return null // solo desde memoria.cobradas (la cuenta ya no está abierta)
    case 'pedido_nuevo':
      return c.etapa === 'nuevo' ? { contexto: `${e} entró y espera confirmación.`, sugerencia: null } : null
    case 'pedido_listo':
      return c.etapa === 'listo' ? { contexto: `${e} ya está listo.`, sugerencia: null } : null
    case 'pedido_despachado':
      return c.etapa === 'despachado' ? { contexto: `${e} ya salió.`, sugerencia: null } : null
  }
}

/** ¿El momento de la regla ya llegó para esta cuenta? (checklist: "toca ahora" frente a "más adelante"). */
export function aplica(regla: Regla, c: CuentaServicio, mem: MemoriaCuenta, ctx: ServicioContexto, ahora: number): boolean {
  return evaluarRegla(regla, c, mem, ctx, ahora) !== null
}

/** Actualiza la memoria con lo que se ve ahora (cuentas nuevas, cambios de contenido, cobradas viejas). Muta `mem`. */
export function observar(mem: MemoriaMotor, cuentas: CuentaServicio[], ahora: number): void {
  for (const c of cuentas) {
    const m = mem.cuentas[c.id]
    if (!m) mem.cuentas[c.id] = { vista: ahora, cambio: ahora, firma: c.firma, mostrados: 0, hechas: [] }
    else if (m.firma !== c.firma) { m.firma = c.firma; m.cambio = ahora }
  }
  mem.cobradas = mem.cobradas.filter(x => ahora - x.at <= COBRADA_VENTANA_MS)
}

/** La cuenta se cobró (o cerró): su despedida queda en espera. */
export function registrarCobrada(mem: MemoriaMotor, id: string, etiqueta: string, ahora: number): void {
  if (!mem.cobradas.some(x => x.id === id)) mem.cobradas.push({ id, etiqueta, at: ahora })
}

/** Marca reglas como resueltas en una cuenta (las que ya están en el checklist del servidor). Muta `mem`. */
export function resolver(mem: MemoriaMotor, cuentaId: string, reglaIds: string[], ahora: number): void {
  const m = mem.cuentas[cuentaId] ?? (mem.cuentas[cuentaId] = { vista: ahora, cambio: ahora, firma: '', mostrados: 0, hechas: [] })
  for (const r of reglaIds) if (!m.hechas.includes(r)) m.hechas.push(r)
}

/** Anota que la tarjeta salió: cuenta para el tope, la regla no vuelve en esa cuenta y arranca su cooldown. Muta `mem`. */
export function anotarMostrado(mem: MemoriaMotor, tip: Tip, ahora: number): void {
  resolver(mem, tip.cuentaId, [tip.regla.id], ahora)
  mem.cuentas[tip.cuentaId].mostrados += 1
  mem.ultimaPorRegla[tip.regla.id] = ahora
  if (tip.regla.momento === 'cobrada') mem.cobradas = mem.cobradas.filter(x => x.id !== tip.cuentaId)
}

/** La mejor tarjeta para mostrar ahora, o null. No muta la memoria. */
export function siguienteTip(
  ctx: ServicioContexto, reglas: Regla[], cuentas: CuentaServicio[], mem: MemoriaMotor, ahora: number, abiertaId: string | null,
): Tip | null {
  if (!ctx.activo) return null
  let mejor: { tip: Tip; puntos: number } | null = null
  const considerar = (tip: Tip, puntos: number): void => { if (!mejor || puntos > mejor.puntos) mejor = { tip, puntos } }
  const libre = (r: Regla): boolean => ahora - (mem.ultimaPorRegla[r.id] ?? -Infinity) >= r.cooldownMs
  const conCupo = (m: MemoriaCuenta | undefined): boolean => (m?.mostrados ?? 0) < ctx.ajustes.max_por_cuenta

  for (const c of cuentas) {
    const m = mem.cuentas[c.id]
    if (!m || !conCupo(m)) continue
    for (const r of reglas) {
      if (r.momento === 'cobrada' || m.hechas.includes(r.id) || !libre(r)) continue
      const ok = evaluarRegla(r, c, m, ctx, ahora)
      if (ok) considerar({ clave: `${c.id}:${r.id}`, cuentaId: c.id, etiqueta: c.etiqueta, regla: r, ...ok }, r.prioridad + (c.id === abiertaId ? BONO_ABIERTA : 0))
    }
  }
  for (const x of mem.cobradas) {
    const m = mem.cuentas[x.id]
    if (!conCupo(m)) continue
    for (const r of reglas) {
      if (r.momento !== 'cobrada' || m?.hechas.includes(r.id) || !libre(r)) continue
      considerar({ clave: `${x.id}:${r.id}`, cuentaId: x.id, etiqueta: x.etiqueta, regla: r, contexto: `${x.etiqueta} ya pagó.`, sugerencia: null }, r.prioridad)
    }
  }
  return (mejor as { tip: Tip } | null)?.tip ?? null
}
