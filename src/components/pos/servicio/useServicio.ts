'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { businessHour } from '@/lib/business-day'
import { franjaDeHora } from '@/lib/servicio/momentos'
import { ASISTENTE_DEFECTO } from '@/lib/servicio/asistente'
import type { Asistente } from '@/lib/servicio/asistente'
import { ID_QUIETA, aplica, anotarMostrado, memoriaVacia, observar, registrarCobrada, reglasDe, resolver, siguienteTip } from '@/lib/servicio/motor'
import type { CuentaServicio, Tip } from '@/lib/servicio/motor'
import type { CheckDTO, EstadoCheck, ResultadoSugerencia, RitualDTO, ServicioContexto, SugerenciaPost } from '@/types/servicio'

/**
 * El asistente en una pantalla de cuentas (/mesero o Modo Caja): carga el contexto del negocio, observa las cuentas, pide al
 * motor UNA tarjeta a la vez y guarda en el servidor lo que el equipo marca (Hecho / Ahora no). Nunca bloquea: si la red
 * falla, la tarjeta se cierra igual y el servicio sigue.
 */

/** Cada cuánto se reevalúa (minutos tras marchar, mesa quieta). */
const TICK_MS = 5_000
/** El contexto (rituales, sugerencias, stock) se relee cada 5 min. */
const CONTEXTO_MS = 5 * 60_000
/** Una tarjeta sin tocar se aparta sola al minuto (no se guarda nada). */
const AUTOCIERRE_MS = 60_000

export type EstadoRitual = EstadoCheck | 'ahora' | 'luego'
export interface ItemChecklist { ritual: RitualDTO; estado: EstadoRitual; quien: string | null; hora: string | null }

export interface ServicioUi {
  activo:       boolean
  apagadoPorMi: boolean
  /** Quién habla en la tarjeta (versión del dueño). Hasta cargar el contexto, el de siempre. */
  asistente:    Asistente
  tip:          Tip | null
  checklist:    ItemChecklist[]
  hecho:        (tip: Tip) => void
  ahoraNo:      (tip: Tip) => void
  /** "Agregar" de la tarjeta: la pantalla ya sumó el producto; aquí se cierra como hecho y la sugerencia queda medida. */
  agregado:     (tip: Tip) => void
  /** Desde el checklist de la cuenta abierta: marca el ritual como hecho. */
  marcar:       (ritual: RitualDTO) => void
  /** El usuario apaga (o vuelve a encender) al asistente para sí mismo. */
  preferencia:  (activo: boolean) => Promise<void>
  /** La cuenta se cobró o se cerró: puede salir la despedida. */
  cobrada:      (id: string, etiqueta: string) => void
}

const reglaDeCheck = (c: CheckDTO): string | null => (c.ritual_id !== null ? `r:${c.ritual_id}` : c.momento === 'quieta' ? ID_QUIETA : null)
const horaCorta = (iso: string): string => new Date(iso).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: false })

/** Pantallas sin mesas (POS clásico, Pedidos): sin "mesa quieta" del sistema; en Pedidos tampoco "Combina con…". */
export interface OpcionesServicio { quieta?: boolean; combina?: boolean }

/**
 * El hook vive DENTRO de la pantalla (Modo Caja, /mesero): un error del motor aquí no lo ataja ningún límite de errores y
 * desmontaría la pantalla entera. Por eso cada paso del motor corre protegido: si lanza (p. ej. un contexto mal formado),
 * el asistente se apaga en esta pantalla hasta recargar y Cobrar / Marchar siguen funcionando.
 */
function protegido<T>(paso: () => T, siFalla: T, apagar: () => void): T {
  try {
    return paso()
  } catch (e) {
    console.warn('[asistente] se apagó por un error; el servicio sigue', e)
    apagar()
    return siFalla
  }
}

export function useServicio(cuentas: CuentaServicio[], abiertaId: string | null, opciones: OpcionesServicio = {}): ServicioUi {
  const conQuieta = opciones.quieta !== false
  const conCombina = opciones.combina !== false
  const [roto, setRoto] = useState(false)
  // Un fallo puede ocurrir al pintar (useMemo): ahí no se cambia estado; se anota y el efecto del final apaga al asistente.
  const fallo = useRef(false)
  const apagar = useCallback((): void => { fallo.current = true }, [])
  const [ctxCargado, setCtx] = useState<ServicioContexto | null>(null)
  const ctx = roto ? null : ctxCargado
  const [tip, setTip] = useState<Tip | null>(null)
  const [checks, setChecks] = useState<CheckDTO[]>([])
  const [ahora, setAhora] = useState(() => Date.now())
  const mem = useRef(memoriaVacia())
  const vivo = useRef({ cuentas, ctx })
  vivo.current = { cuentas, ctx }

  const cargarContexto = useCallback(async (): Promise<void> => {
    try {
      const r = await fetch('/api/servicio/contexto', { cache: 'no-store' })
      if (r.ok) setCtx(await r.json() as ServicioContexto)
    } catch { /* sin red: el asistente espera al próximo ciclo */ }
  }, [])

  useEffect(() => {
    void cargarContexto()
    const t = setInterval(() => { void cargarContexto() }, CONTEXTO_MS)
    const reloj = setInterval(() => setAhora(Date.now()), TICK_MS)
    return () => { clearInterval(t); clearInterval(reloj) }
  }, [cargarContexto])

  const reglas = useMemo(
    () => protegido(() => reglasDe(ctx?.rituales ?? [], conCombina && ctx?.combina.activo === true, conQuieta, ctx?.asistente.trato), [], apagar),
    [ctx, conCombina, conQuieta, apagar],
  )
  const activo = ctx?.activo === true

  // Checklist del servidor de las cuentas a la vista (otra tableta pudo marcar algo): se relee al cambiar el conjunto.
  const ids = useMemo(() => cuentas.map(c => c.id).filter(id => /^\d+$/.test(id)).sort().join(','), [cuentas])
  useEffect(() => {
    if (!activo || !ids) return
    let vigente = true
    const pedido = new Date().toISOString()
    fetch(`/api/servicio/checks?cuenta=${ids}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() as Promise<{ checks: CheckDTO[] }> : null))
      .then(d => {
        if (!d || !vigente) return
        const t = Date.now()
        for (const c of d.checks) { const r = reglaDeCheck(c); if (r) resolver(mem.current, String(c.cuenta_id), [r], t) }
        // Una marca hecha aquí mientras la lectura iba en camino (el aviso se responde apenas sale) aún no viene del
        // servidor: se conserva, para que el checklist no la pierda.
        const mismo = (a: CheckDTO, b: CheckDTO): boolean => a.cuenta_id === b.cuenta_id && a.ritual_id === b.ritual_id && a.momento === b.momento
        setChecks(prev => [...d.checks, ...prev.filter(c => c.created_at >= pedido && !d.checks.some(x => mismo(x, c)))])
      })
      .catch(() => { /* sin red: se queda lo local */ })
    return () => { vigente = false }
  }, [activo, ids])

  // Venta sugerida: cada tarjeta con producto se mide (mostrada → agregada / ignorada) en servicio_sugerencias. Nunca bloquea.
  const medir = useCallback((t: Tip, resultado: ResultadoSugerencia): void => {
    const id = Number(t.cuentaId)
    if (!t.sugerencia || !Number.isInteger(id) || id <= 0) return
    const body: SugerenciaPost = {
      cuenta_id: id, cuenta_etiqueta: t.etiqueta.slice(0, 60), producto_id: t.sugerencia.producto.id,
      origen_id: t.sugerencia.origenId, tipo: t.sugerencia.tipo, resultado,
      // La franja con la que el motor eligió (la hora del negocio en esta pantalla).
      franja: franjaDeHora(businessHour(new Date())),
    }
    void fetch('/api/servicio/sugerencias', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .catch(() => { /* sin red: la medición se pierde, el servicio sigue */ })
  }, [])

  // Observa las cuentas y, si no hay tarjeta a la vista, pide la siguiente (máx. 1 visible).
  useEffect(() => {
    if (!ctx) return
    const t = Date.now()
    const siguiente = protegido(() => {
      observar(mem.current, cuentas, t)
      if (tip || !ctx.activo) return null
      const nuevo = siguienteTip(ctx, reglas, cuentas, mem.current, t, abiertaId)
      if (nuevo) anotarMostrado(mem.current, nuevo, t)
      return nuevo
    }, null, apagar)
    if (!siguiente) return
    setTip(siguiente)
    medir(siguiente, 'mostrada')
  }, [ctx, reglas, cuentas, abiertaId, ahora, tip, medir, apagar])

  useEffect(() => {
    if (!tip) return
    const t = setTimeout(() => {
      setTip(actual => (actual?.clave === tip.clave ? null : actual))
      medir(tip, 'ignorada')
    }, AUTOCIERRE_MS)
    return () => clearTimeout(t)
  }, [tip, medir])

  const guardar = useCallback((cuentaId: string, etiqueta: string, ritual: { ritualId: number | null; texto: string; momento: RitualDTO['momento'] }, estado: EstadoCheck): void => {
    const id = Number(cuentaId)
    if (!Number.isInteger(id) || id <= 0) return
    const local: CheckDTO = {
      cuenta_id: id, ritual_id: ritual.ritualId, ritual_texto: ritual.texto, momento: ritual.momento, estado, usuario: 'Tú', created_at: new Date().toISOString(),
    }
    setChecks(prev => {
      const previo = prev.find(c => c.cuenta_id === id && c.ritual_id !== null && c.ritual_id === ritual.ritualId)
      if (previo?.estado === 'hecho' && estado === 'omitido') return prev // "Hecho" gana (igual que el servidor)
      return [...prev.filter(c => c !== previo), local]
    })
    void fetch('/api/servicio/checks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cuenta_id: id, cuenta_etiqueta: etiqueta.slice(0, 60), ritual_id: ritual.ritualId, ritual_texto: ritual.texto, momento: ritual.momento, estado }),
    }).catch(() => { /* sin red: la marca queda solo en esta pantalla */ })
  }, [])

  const cerrar = (t: Tip, estado: EstadoCheck, resultado: ResultadoSugerencia = 'ignorada'): void => {
    setTip(actual => (actual?.clave === t.clave ? null : actual))
    guardar(t.cuentaId, t.etiqueta, { ritualId: t.regla.ritualId, texto: t.regla.texto, momento: t.regla.momento }, estado)
    medir(t, resultado)
  }

  const marcar = (ritual: RitualDTO): void => {
    if (!abiertaId) return
    const c = cuentas.find(x => x.id === abiertaId)
    if (!c) return
    resolver(mem.current, abiertaId, [`r:${ritual.id}`], Date.now())
    if (tip?.cuentaId === abiertaId && tip.regla.ritualId === ritual.id) setTip(null)
    guardar(abiertaId, c.etiqueta, { ritualId: ritual.id, texto: ritual.texto, momento: ritual.momento }, 'hecho')
  }

  const preferencia = async (encender: boolean): Promise<void> => {
    if (!encender) setTip(null)
    setCtx(prev => (prev ? { ...prev, activo: encender && (prev.activo || prev.apagadoPorMi), apagadoPorMi: !encender } : prev))
    try {
      // Sin red: la preferencia queda solo en esta pantalla (nunca una promesa rechazada sin manejar).
      await fetch('/api/servicio/preferencia', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ activo: encender }) })
        .catch(() => undefined)
    } finally {
      void cargarContexto()
    }
  }

  const cobrada = useCallback((id: string, etiqueta: string): void => {
    protegido(() => registrarCobrada(mem.current, id, etiqueta, Date.now()), undefined, apagar)
    setAhora(Date.now())
  }, [apagar])

  // Checklist de la cuenta abierta: cada ritual con su estado (hecho / ahora no / toca ahora / más adelante).
  const abierta = abiertaId ? cuentas.find(c => c.id === abiertaId) ?? null : null
  const checklist: ItemChecklist[] = !ctx?.activo || !abierta ? [] : protegido(() => ctx.rituales.map((r): ItemChecklist => {
    const marca = checks.filter(c => String(c.cuenta_id) === abierta.id && c.ritual_id === r.id)
      .sort((a, b) => (a.estado === 'hecho' ? -1 : 1) - (b.estado === 'hecho' ? -1 : 1))[0]
    if (marca) return { ritual: r, estado: marca.estado, quien: marca.usuario, hora: horaCorta(marca.created_at) }
    const regla = reglas.find(x => x.ritualId === r.id)
    const m = mem.current.cuentas[abierta.id]
    const ya = !!regla && !!m && aplica(regla, abierta, m, ctx, ahora)
    return { ritual: r, estado: ya ? 'ahora' : 'luego', quien: null, hora: null }
  }), [], apagar)

  // Último efecto del hook: corre después de los demás en cada render, así recoge también un fallo del motor en un efecto.
  useEffect(() => { if (fallo.current && !roto) setRoto(true) })

  return {
    activo, apagadoPorMi: ctx?.apagadoPorMi === true, asistente: ctx?.asistente ?? ASISTENTE_DEFECTO, tip: roto ? null : tip, checklist,
    hecho: t => cerrar(t, 'hecho'), ahoraNo: t => cerrar(t, 'omitido'), agregado: t => cerrar(t, 'hecho', 'agregada'), marcar, preferencia, cobrada,
  }
}
