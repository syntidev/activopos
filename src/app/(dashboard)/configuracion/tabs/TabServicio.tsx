'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Award, ConciergeBell, Lightbulb, ListChecks, Plus, Shapes, Sparkles, Trash2, UserRound, Users, Wand2 } from 'lucide-react'
import Link from 'next/link'
import { BarraGuardar, Button, Campo, FilaSwitch, Seccion, useToast } from '@/components/ui'
import {
  CHEQUEO_MIN, CONFIANZA_MIN, MIN_OPINIONES, MOMENTOS, MOMENTO_ETIQUETA, PLANTILLAS, QUIETA_MIN, RITUALES_MAX, SOPORTE_MIN, TEXTO_MAX,
  TIPOS_CATEGORIA, TIPO_CATEGORIA_ETIQUETA, TOPE_CUENTA, asistenteDe, textoEnTrato, textoPlantilla,
} from '@/lib/servicio/momentos'
import {
  DEFINICION_ASISTENTE, NOMBRE_PROPIO_MAX, VERSIONES_ASISTENTE, aQuien, nombrePropioSchema, presentacion, pronombre, quien, v,
} from '@/lib/servicio/asistente'
import type { Asistente, VersionAsistente } from '@/lib/servicio/asistente'
import type { Tip } from '@/lib/servicio/motor'
import { AsistenteTarjeta } from '@/components/pos/servicio/AsistenteTarjeta'
import type { ClavePlantilla, Momento, ServicioAjustes, TipoCategoria } from '@/lib/servicio/momentos'
import type { ServicioConfigDTO } from '@/types/servicio'
import styles from '../configuracion.module.css'
import own from './TabServicio.module.css'

/** Ritual en edición: `id` ausente = nuevo (se crea al guardar); `clave` solo identifica la fila en pantalla. */
interface RitualForm { clave: string; id?: number; texto: string; momento: Momento; activo: boolean }

const ROL: Record<string, string> = { admin: 'Administrador', cashier: 'Cajero', mesero: 'Mesero' }
let secuencia = 0
const nuevaClave = (): string => `n${++secuencia}`
const sinAcentos = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()

/** Número del campo dentro de su rango; fuera de rango o vacío devuelve null (no se guarda). */
function enRango(texto: string, r: { min: number; max: number }): number | null {
  const n = Number(texto)
  return Number.isInteger(n) && n >= r.min && n <= r.max ? n : null
}

/** La tarjeta de muestra: el asistente se presenta y recuerda el primer ritual de la plantilla, en su trato. */
function tipDeMuestra(a: Asistente): Tip {
  const texto = textoPlantilla(PLANTILLAS[0].rituales[0], a.trato)
  return {
    clave: `vista:${a.version}:${a.nombre ?? ''}`, cuentaId: 'vista', etiqueta: 'Mesa 4',
    regla: { id: 'vista', ritualId: null, momento: 'abrir', texto, prioridad: 0, cooldownMs: 0 },
    contexto: presentacion(a), sugerencia: null,
  }
}

/**
 * Configuración › Servicio: el asistente de servicio (/mesero, Modo Caja, POS y Pedidos). El dueño elige su versión (nombre y
 * tono) con vista previa, lo enciende, decide los
 * tiempos y el tope de tarjetas, edita los rituales de su operación (con la plantilla de comida a un toque), corrige qué
 * categoría es plato fuerte, postre o bebida, y lo apaga para quien no lo quiera. Todo se guarda junto (PUT /api/servicio/config).
 */
export function TabServicio() {
  const { toast } = useToast()
  const [datos, setDatos] = useState<ServicioConfigDTO | null>(null)
  const [error, setError] = useState('')
  const [ajustes, setAjustes] = useState<ServicioAjustes | null>(null)
  const [tiempos, setTiempos] = useState({ chequeo: '', quieta: '', tope: '', soporte: '', confianza: '', opiniones: '' })
  const [rituales, setRituales] = useState<RitualForm[]>([])
  const [guardando, setGuardando] = useState(false)
  const [sucio, setSucio] = useState(false)

  const cargarForm = useCallback((d: ServicioConfigDTO): void => {
    setDatos(d)
    setAjustes(d.ajustes)
    setTiempos({
      chequeo: String(d.ajustes.chequeo_min), quieta: String(d.ajustes.quieta_min), tope: String(d.ajustes.max_por_cuenta),
      soporte: String(d.ajustes.soporte_min), confianza: String(d.ajustes.confianza_min), opiniones: String(d.ajustes.equipo_min_opiniones),
    })
    setRituales(d.rituales.map(r => ({ clave: `r${r.id}`, id: r.id, texto: r.texto, momento: r.momento, activo: r.activo })))
    setSucio(false)
  }, [])

  useEffect(() => {
    fetch('/api/servicio/config', { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(); return r.json() as Promise<ServicioConfigDTO> })
      .then(cargarForm)
      .catch(() => setError('No se pudo cargar la configuración de servicio. Recarga la página.'))
  }, [cargarForm])

  const cambiar = (fn: (a: ServicioAjustes) => ServicioAjustes): void => { setAjustes(a => (a ? fn(a) : a)); setSucio(true) }
  const cambiarRituales = (fn: (r: RitualForm[]) => RitualForm[]): void => { setRituales(fn); setSucio(true) }

  /** Por plantilla (comida, tienda, pedidos web): los rituales que aún no están en la lista (mismo texto, sin acentos). */
  const faltantes = useMemo(() => {
    const ya = new Set(rituales.map(r => sinAcentos(r.texto)))
    // Un ritual de plantilla ya está si figura en cualquiera de los dos tratos (tú / usted).
    const falta = (clave: ClavePlantilla) => (PLANTILLAS.find(p => p.clave === clave)?.rituales ?? [])
      .filter(x => !ya.has(sinAcentos(x.texto)) && !ya.has(sinAcentos(x.usted)))
    return { comida: falta('comida'), retail: falta('retail'), catalogo: falta('catalogo') }
  }, [rituales])

  const aplicarPlantilla = (clave: ClavePlantilla): void => {
    const espacio = RITUALES_MAX - rituales.length
    const trato = ajustes ? asistenteDe(ajustes).trato : 'tu'
    const nuevos = faltantes[clave].slice(0, Math.max(0, espacio)).map(p => ({ clave: nuevaClave(), texto: textoPlantilla(p, trato), momento: p.momento, activo: true }))
    if (nuevos.length === 0) return
    cambiarRituales(r => [...r, ...nuevos])
    toast(`${nuevos.length === 1 ? 'Se agregó 1 ritual' : `Se agregaron ${nuevos.length} rituales`} de la plantilla. Revisa y guarda.`, 'success')
  }

  /** Otra versión: los rituales que siguen tal cual salieron de una plantilla pasan al trato nuevo; los escritos a mano, no. */
  const elegirVersion = (version: VersionAsistente): void => {
    if (!ajustes || ajustes.asistente_version === version) return
    const trato = DEFINICION_ASISTENTE[version].trato
    cambiar(a => ({ ...a, asistente_version: version }))
    if (trato !== asistenteDe(ajustes).trato) cambiarRituales(l => l.map(x => ({ ...x, texto: textoEnTrato(x.texto, trato) })))
  }

  const mover = (i: number, d: -1 | 1): void => cambiarRituales(r => {
    const j = i + d
    if (j < 0 || j >= r.length) return r
    const copia = [...r]
    ;[copia[i], copia[j]] = [copia[j], copia[i]]
    return copia
  })

  const guardar = async (): Promise<void> => {
    if (!ajustes) return
    const chequeo = enRango(tiempos.chequeo, CHEQUEO_MIN)
    const quieta = enRango(tiempos.quieta, QUIETA_MIN)
    const tope = enRango(tiempos.tope, TOPE_CUENTA)
    const soporte = enRango(tiempos.soporte, SOPORTE_MIN)
    const confianza = enRango(tiempos.confianza, CONFIANZA_MIN)
    const opiniones = enRango(tiempos.opiniones, MIN_OPINIONES)
    if (chequeo === null || quieta === null || tope === null || soporte === null || confianza === null || opiniones === null) {
      toast('Revisa los números: hay uno fuera de rango.', 'warning'); return
    }
    if (rituales.some(r => !r.texto.trim())) { toast('Hay un ritual sin texto: escríbelo o quítalo.', 'warning'); return }
    const nombre = nombrePropioSchema.safeParse(ajustes.asistente_nombre)
    if (!nombre.success) { toast(nombre.error.issues[0]?.message ?? 'Revisa el nombre del asistente', 'warning'); return }
    setGuardando(true)
    try {
      const r = await fetch('/api/servicio/config', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ajustes: { ...ajustes, asistente_nombre: nombre.data, chequeo_min: chequeo, quieta_min: quieta, max_por_cuenta: tope, soporte_min: soporte, confianza_min: confianza, equipo_min_opiniones: opiniones },
          rituales: rituales.map(x => ({ ...(x.id ? { id: x.id } : {}), texto: x.texto.trim(), momento: x.momento, activo: x.activo })),
        }),
      })
      const body = await r.json().catch(() => null) as (ServicioConfigDTO & { error?: string }) | null
      if (!r.ok || !body) { toast(body?.error ?? 'No se pudo guardar', 'error'); return }
      cargarForm(body)
      toast('Servicio guardado', 'success')
    } catch {
      toast('Sin conexión: no se guardó', 'error')
    } finally {
      setGuardando(false)
    }
  }

  if (error) return <p className={styles.errorMsg} role="alert">{error}</p>
  if (!datos || !ajustes) return <p className={own.cargando}>Cargando…</p>

  const usuariosOff = new Set(ajustes.usuarios_off)
  const asis = asistenteDe(ajustes)
  const nombreValido = nombrePropioSchema.safeParse(ajustes.asistente_nombre)
  const Quien = quien(asis, true)
  const lo = pronombre(asis)
  const campoTiempo = (clave: keyof typeof tiempos, label: string, hint: string, r: { min: number; max: number }) => (
    <Campo
      label={label} hint={hint} type="number" inputMode="numeric" min={r.min} max={r.max} step={1}
      value={tiempos[clave]}
      error={tiempos[clave] !== '' && enRango(tiempos[clave], r) === null ? `Entre ${r.min} y ${r.max}` : undefined}
      onChange={e => { setTiempos(t => ({ ...t, [clave]: e.target.value })); setSucio(true) }}
      data-testid={`servicio-${clave}`}
    />
  )

  return (
    <div className={own.tab} data-testid="tab-servicio">
      <Seccion
        titulo="Tu asistente de servicio"
        descripcion={`En el Modo mesero, el Modo Caja, el POS de tienda y Pedidos, ${quien(asis)} recuerda con una tarjeta discreta lo que toca: saludar, llevar las salsas, ofrecer el postre o el accesorio que combina, explicar la garantía, avisar que el pedido está listo. Nunca tapa Cobrar ni Marchar.`}
        icono={<ConciergeBell size={18} aria-hidden="true" />}
      >
        <FilaSwitch
          etiqueta={`Encender ${aQuien(asis)}`}
          ayuda="Apagado, no sale ninguna tarjeta ni el checklist de la cuenta."
          activo={ajustes.activo}
          onChange={v => cambiar(a => ({ ...a, activo: v }))}
        />
        <div className={own.tiempos}>
          {campoTiempo('chequeo', 'Pasar a preguntar a los (min)', 'Minutos después de marchar.', CHEQUEO_MIN)}
          {campoTiempo('quieta', 'Mesa sin movimiento a los (min)', 'Cuenta sin cambios.', QUIETA_MIN)}
          {campoTiempo('tope', 'Máximo de tarjetas por cuenta', 'Para no saturar a nadie.', TOPE_CUENTA)}
        </div>
      </Seccion>

      <Seccion
        titulo="Nombre y tono"
        descripcion="Elige quién le habla a tu equipo. El tono (tú o usted) y el género se aplican a las tarjetas, «Combina con…», tus avisos del día, los consejos, «Mi turno» y los rituales que siguen igual que en la plantilla. Lo que escribiste a mano no se toca."
        icono={<UserRound size={18} aria-hidden="true" />}
      >
        <div className={own.asistente} data-ajuste="asistente">
          <div className={own.versiones} role="group" aria-label="Versión del asistente" data-testid="servicio-versiones">
            {VERSIONES_ASISTENTE.map(id => {
              const d = DEFINICION_ASISTENTE[id]
              const elegida = ajustes.asistente_version === id
              return (
                <div key={id} className={own.version} data-elegida={elegida ? '1' : '0'}>
                  <Button
                    variant={elegida ? 'primary' : 'secondary'} aria-pressed={elegida} onClick={() => elegirVersion(id)}
                    data-testid={`servicio-version-${id}`}
                  >
                    {d.titulo}
                  </Button>
                  <p className={own.versionNota}>{d.descripcion}</p>
                </div>
              )
            })}
          </div>
          <Campo
            label="Nombre propio (opcional)" maxLength={NOMBRE_PROPIO_MAX} value={ajustes.asistente_nombre}
            placeholder={DEFINICION_ASISTENTE[ajustes.asistente_version].nombre ?? 'Sin nombre'}
            hint={`Reemplaza el nombre y mantiene el tono de la versión elegida. Hasta ${NOMBRE_PROPIO_MAX} caracteres; vacío = el de la versión.`}
            error={nombreValido.success ? undefined : nombreValido.error.issues[0]?.message}
            onChange={e => { const valor = e.target.value; cambiar(a => ({ ...a, asistente_nombre: valor })) }}
            data-testid="servicio-asistente-nombre"
          />
          <div className={own.vista} data-testid="servicio-vista-previa">
            <p className={own.vistaTitulo}>Vista previa</p>
            <AsistenteTarjeta
              tip={tipDeMuestra(asis)} asistente={asis} rate={0} mode="bcv" donde="vista"
              onHecho={() => undefined} onAhoraNo={() => undefined} onApagar={() => undefined}
            />
          </div>
        </div>
      </Seccion>

      <Seccion
        titulo="Rituales de tu operación"
        descripcion={`Lo que tu equipo hace en cada momento: de la mesa, del ticket de la tienda (al abrir, primer producto, accesorio que combina, cobrado) o del pedido web (nuevo, listo, despachado). ${Quien} los recuerda en orden y cada mesa lleva su checklist: quién lo hizo y a qué hora.`}
        icono={<ListChecks size={18} aria-hidden="true" />}
      >
        {rituales.length === 0 && (
          <p className={own.vacio}>Aún no tienes rituales. Empieza con la plantilla de tu negocio (comida, tienda o pedidos web) y ajústala.</p>
        )}
        <ol className={own.rituales} data-testid="servicio-rituales">
          {rituales.map((r, i) => (
            <li key={r.clave} className={own.ritual} data-activo={r.activo ? '1' : '0'}>
              <div className={own.ritualTexto}>
                <Campo
                  label={`Ritual ${i + 1}`} value={r.texto} maxLength={TEXTO_MAX} placeholder={v(asis, 'Ej.: Lleva agua y servilletas', 'Ej.: Lleve agua y servilletas')}
                  onChange={e => { const v = e.target.value; cambiarRituales(l => l.map(x => (x.clave === r.clave ? { ...x, texto: v } : x))) }}
                />
              </div>
              <div className={own.ritualMomento}>
                <Campo
                  as="select" label="Cuándo" value={r.momento}
                  onChange={e => { const v = e.target.value as Momento; cambiarRituales(l => l.map(x => (x.clave === r.clave ? { ...x, momento: v } : x))) }}
                >
                  {MOMENTOS.map(m => <option key={m} value={m}>{MOMENTO_ETIQUETA[m]}</option>)}
                </Campo>
              </div>
              <div className={own.ritualAcciones}>
                <FilaSwitch
                  etiqueta={r.activo ? 'Activo' : 'Pausado'} activo={r.activo}
                  onChange={v => cambiarRituales(l => l.map(x => (x.clave === r.clave ? { ...x, activo: v } : x)))}
                />
                <Button variant="ghost" size="md" aria-label={`Subir ${r.texto || 'ritual'}`} disabled={i === 0} onClick={() => mover(i, -1)}><ArrowUp size={18} aria-hidden="true" /></Button>
                <Button variant="ghost" size="md" aria-label={`Bajar ${r.texto || 'ritual'}`} disabled={i === rituales.length - 1} onClick={() => mover(i, 1)}><ArrowDown size={18} aria-hidden="true" /></Button>
                <Button variant="ghost" size="md" aria-label={`Quitar ${r.texto || 'ritual'}`} onClick={() => cambiarRituales(l => l.filter(x => x.clave !== r.clave))}><Trash2 size={18} aria-hidden="true" /></Button>
              </div>
            </li>
          ))}
        </ol>
        <div className={own.botones}>
          <Button
            variant="secondary" leftIcon={<Plus size={18} aria-hidden="true" />} disabled={rituales.length >= RITUALES_MAX}
            onClick={() => cambiarRituales(l => [...l, { clave: nuevaClave(), texto: '', momento: 'abrir', activo: true }])}
          >
            Agregar ritual
          </Button>
          {PLANTILLAS.map(p => (
            <Button
              key={p.clave}
              variant="secondary" leftIcon={<Wand2 size={18} aria-hidden="true" />} disabled={faltantes[p.clave].length === 0}
              onClick={() => aplicarPlantilla(p.clave)} data-testid={p.clave === 'comida' ? 'servicio-plantilla' : `servicio-plantilla-${p.clave}`}
            >
              {faltantes[p.clave].length === 0 ? `Plantilla de ${p.nombre} aplicada` : `Aplicar plantilla de ${p.nombre}`}
            </Button>
          ))}
        </div>
      </Seccion>

      <Seccion
        titulo="Combina con…"
        descripcion={`${Quien} mira tus ventas de los últimos 60 días: si quien pide una hamburguesa casi siempre lleva papas, se las recuerda al mesero cuando la mesa pide la hamburguesa. Distingue mañana, mediodía, tarde y noche, y nunca ofrece algo agotado.`}
        icono={<Sparkles size={18} aria-hidden="true" />}
      >
        <FilaSwitch
          etiqueta="Sugerir lo que combina"
          ayuda="Usa solo pares reales de tus tickets: sin ventas suficientes, no sugiere nada."
          activo={ajustes.combina_activo}
          onChange={v => cambiar(a => ({ ...a, combina_activo: v }))}
        />
        <div className={own.tiempos} data-ajuste="combina">
          {campoTiempo('soporte', 'Mínimo de tickets juntos', 'Cuántas veces salieron juntos en 60 días.', SOPORTE_MIN)}
          {campoTiempo('confianza', 'Mínimo de confianza (%)', 'De cada 100 que piden el primero, cuántos llevan el segundo.', CONFIANZA_MIN)}
        </div>
        <p className={own.vacio}>
          Qué se sugiere y cuánto vende: <Link href="/reportes/venta-sugerida">Reportes › Venta sugerida</Link>.
        </p>
      </Seccion>

      <Seccion
        titulo="Qué es cada categoría"
        descripcion={`${Quien} sugiere el postre o la bebida cuando una mesa pidió plato fuerte y no tiene. Solo ofrece productos que de verdad tienes (nunca agotados), empezando por los que más vendes.`}
        icono={<Shapes size={18} aria-hidden="true" />}
      >
        {datos.categorias.length === 0 ? <p className={own.vacio}>Aún no tienes categorías activas.</p> : (
          <div className={own.categorias}>
            {datos.categorias.map(c => {
              const elegido = ajustes.tipos_categoria[String(c.id)]
              return (
                <Campo
                  key={c.id} as="select" label={c.nombre} value={elegido ?? c.deducido}
                  hint={elegido && elegido !== c.deducido ? `Tú lo elegiste (por el nombre sería ${TIPO_CATEGORIA_ETIQUETA[c.deducido].toLowerCase()})` : 'Por el nombre de la categoría'}
                  onChange={e => {
                    const v = e.target.value as TipoCategoria
                    cambiar(a => {
                      const t = { ...a.tipos_categoria }
                      if (v === c.deducido) delete t[String(c.id)]; else t[String(c.id)] = v
                      return { ...a, tipos_categoria: t }
                    })
                  }}
                >
                  {TIPOS_CATEGORIA.map(t => <option key={t} value={t}>{TIPO_CATEGORIA_ETIQUETA[t]}</option>)}
                </Campo>
              )
            })}
          </div>
        )}
      </Seccion>

      <Seccion
        titulo="Estímulo al equipo"
        descripcion="«Mi turno» le muestra a cada mesero y cajero solo sus números: lo verificado (opinión privada de sus mesas, rituales que el cliente confirmó al opinar, sugerencias cobradas, postres vendidos, ticket promedio) y, aparte, lo que marcó «Hecho», que es informativo y no suma. Cada lunes salen los reconocimientos de la semana, solo con lo verificado. Nada de esto usa reseñas de Google."
        icono={<Award size={18} aria-hidden="true" />}
      >
        <div data-ajuste="equipo">
          <FilaSwitch
            etiqueta="Mostrar los reconocimientos al equipo"
            ayuda="Mejor servicio, Más postres vendidos y Mesa perfecta, con el nombre de quien lo ganó (sin sus números). Salen solo de lo verificado (opinión y confirmaciones del cliente, lo cobrado), nunca de lo marcado «Hecho». Apagado, solo los ves tú."
            activo={ajustes.equipo_reconocimientos}
            onChange={v => cambiar(a => ({ ...a, equipo_reconocimientos: v }))}
          />
          <FilaSwitch
            etiqueta="Resumen semanal en Notificaciones"
            ayuda="Cada semana cerrada (lunes a domingo), un aviso con lo verificado (opinión, rituales que confirmaron los clientes, venta sugerida cobrada, postres vendidos) y los reconocimientos; lo marcado por el equipo, aparte e informativo."
            activo={ajustes.equipo_resumen}
            onChange={v => cambiar(a => ({ ...a, equipo_resumen: v }))}
          />
          <div className={own.tiempos}>
            {campoTiempo('opiniones', 'Opiniones mínimas para «Mejor servicio»', 'En la semana, para que un promedio cuente.', MIN_OPINIONES)}
          </div>
        </div>
        <p className={own.vacio}>
          Por persona y semana, exportable: <Link href="/reportes/equipo">Desempeño del servicio</Link>.
        </p>
      </Seccion>

      <Seccion
        titulo={`${Quien} para ti`}
        descripcion="En tu Escritorio y en Tu Día, hasta 3 avisos del día sacados de tus datos (lo más vendido con poco stock, opiniones bajas, un ritual que los clientes dicen no notar, venta sugerida que casi no se cobra, cuentas abiertas hace horas) y, de vez en cuando, un consejo para usar mejor ActivoPOS. Solo los ve el dueño; cada uno se descarta por hoy."
        icono={<Lightbulb size={18} aria-hidden="true" />}
      >
        <div data-ajuste="dueno">
          <FilaSwitch
            etiqueta="Avisos del día"
            ayuda={`Salen solo cuando tus datos los justifican y cada uno lleva a su pantalla. No dependen de encender ${aQuien(asis)} para el equipo.`}
            activo={ajustes.avisos_dueno}
            onChange={v => cambiar(a => ({ ...a, avisos_dueno: v }))}
          />
          <FilaSwitch
            etiqueta="Consejos de ActivoPOS"
            ayuda="Un consejo de uso al día (buscar por producto en el Historial, exportar a Excel, pago mixto…). También se apagan desde el propio consejo."
            activo={ajustes.tips_sistema}
            onChange={v => cambiar(a => ({ ...a, tips_sistema: v }))}
          />
        </div>
      </Seccion>

      <Seccion
        titulo="Por persona"
        descripcion={`Apaga ${aQuien(asis)} para quien no ${lo} necesite. Cada quien también puede apagar${lo} desde la tarjeta y volver a encender${lo} en la barra de la tableta.`}
        icono={<Users size={18} aria-hidden="true" />}
      >
        {datos.usuarios.length === 0 ? <p className={own.vacio}>No hay usuarios activos.</p> : datos.usuarios.map(u => (
          <FilaSwitch
            key={u.id}
            etiqueta={u.nombre}
            ayuda={ROL[u.rol] ?? u.rol}
            activo={!usuariosOff.has(u.id)}
            onChange={v => cambiar(a => ({ ...a, usuarios_off: v ? a.usuarios_off.filter(id => id !== u.id) : [...a.usuarios_off, u.id] }))}
          />
        ))}
      </Seccion>

      <BarraGuardar onGuardar={() => { void guardar() }} guardando={guardando} disabled={!sucio} estado={sucio ? 'Cambios sin guardar' : undefined} etiqueta="Guardar servicio" />
    </div>
  )
}
