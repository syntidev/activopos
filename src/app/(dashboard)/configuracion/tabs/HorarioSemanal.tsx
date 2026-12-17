'use client'

import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { DAY_KEYS } from '@/lib/carta/settings'
import styles from '../configuracion.module.css'
import own from './TabCarta.module.css'
import { useGuardadoSeccion } from '../guardado'

type Dia = (typeof DAY_KEYS)[number]
type Tramo = [string, string]
type Horario = Record<Dia, Tramo[]>

const DAY_LONG: Record<Dia, string> = { lun: 'Lunes', mar: 'Martes', mie: 'Miércoles', jue: 'Jueves', vie: 'Viernes', sab: 'Sábado', dom: 'Domingo' }
const MAX_TRAMOS = 4
const TRAMO_NUEVO: Tramo = ['09:00', '18:00']

const horarioVacio = (): Horario => ({ lun: [], mar: [], mie: [], jue: [], vie: [], sab: [], dom: [] })
const desdeApi = (h: Partial<Record<Dia, Tramo[]>> | null): Horario => ({ ...horarioVacio(), ...(h ?? {}) })

interface Props {
  /** Texto de ayuda bajo el título (la Carta y el catálogo estándar lo explican distinto). */
  ayuda: string
}

/**
 * Horario semanal por día (settings.carta_hours, hora de Caracas). Lo usan la Carta y el catálogo estándar: de aquí sale el
 * estado Abierto/Cerrado del catálogo público. Carga y guarda solo con /api/config/carta (business_id de la sesión).
 */
export function HorarioSemanal({ ayuda }: Props) {
  const [base, setBase] = useState<string>('')
  const { toast } = useToast()
  const [horario, setHorario] = useState<Horario>(horarioVacio())
  const [errorDia, setErrorDia] = useState<Dia | null>(null)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    let vivo = true
    fetch('/api/config/carta')
      .then(r => (r.ok ? r.json() as Promise<{ config: { hours: Partial<Record<Dia, Tramo[]>> | null } }> : Promise.reject(new Error())))
      .then(j => { if (vivo) { const h = desdeApi(j.config.hours); setHorario(h); setBase(JSON.stringify(h)) } })
      .catch(() => { if (vivo) toast('No se pudo cargar el horario.', 'error') })
    return () => { vivo = false }
  }, [toast])

  const cambiarTramo = (dia: Dia, i: number, pos: 0 | 1, valor: string): void => {
    setErrorDia(null)
    setHorario(h => ({ ...h, [dia]: h[dia].map((t, j) => (j === i ? (pos === 0 ? [valor, t[1]] : [t[0], valor]) : t) as Tramo) }))
  }
  const agregarTramo = (dia: Dia): void => setHorario(h => ({ ...h, [dia]: h[dia].length < MAX_TRAMOS ? [...h[dia], TRAMO_NUEVO] : h[dia] }))
  const quitarTramo = (dia: Dia, i: number): void => { setErrorDia(null); setHorario(h => ({ ...h, [dia]: h[dia].filter((_, j) => j !== i) })) }

  const guardar = async (): Promise<boolean> => {
    const malo = DAY_KEYS.find(d => horario[d].some(([a, b]) => !a || !b || a >= b))
    if (malo) { setErrorDia(malo); return false }
    setGuardando(true)
    const res = await fetch('/api/config/carta', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ carta_hours: horario }) })
    setGuardando(false)
    if (!res.ok) { toast('No se pudo guardar. Intenta de nuevo.', 'error'); return false }
    toast('Horario guardado.', 'success')
    setBase(JSON.stringify(horario))
    return true
  }
  // Dentro de Configuración se guarda con la barra de la sección (guardado.tsx); fuera, con su botón.
  const enBarra = useGuardadoSeccion('horario-semanal', base !== '' && JSON.stringify(horario) !== base, guardar)

  return (
    <section className={styles.formCard} aria-labelledby="carta-horario">
      <h3 className={styles.formCardTitle} id="carta-horario">Horario</h3>
      <p className={own.ayuda}>{ayuda}</p>
      <div className={own.dias}>
        {DAY_KEYS.map(d => (
          <div key={d} className={own.dia} data-testid={'carta-cfg-dia-' + d}>
            <div className={own.diaCab}>
              <b>{DAY_LONG[d]}</b>
              {horario[d].length === 0 && <span className={own.cerrado}>Cerrado</span>}
            </div>
            {horario[d].map((t, i) => (
              <div key={i} className={own.tramo}>
                <input type="time" className={own.hora} value={t[0]} onChange={e => cambiarTramo(d, i, 0, e.target.value)} aria-label={DAY_LONG[d] + ' abre, tramo ' + (i + 1)} />
                <span aria-hidden="true">a</span>
                <input type="time" className={own.hora} value={t[1]} onChange={e => cambiarTramo(d, i, 1, e.target.value)} aria-label={DAY_LONG[d] + ' cierra, tramo ' + (i + 1)} />
                <button type="button" className={own.icono} onClick={() => quitarTramo(d, i)} aria-label={'Quitar tramo ' + (i + 1) + ' del ' + DAY_LONG[d]}><Trash2 size={18} aria-hidden="true" /></button>
              </div>
            ))}
            {horario[d].length < MAX_TRAMOS && (
              <button type="button" className={own.agregar} onClick={() => agregarTramo(d)} data-testid={'carta-cfg-agregar-' + d}><Plus size={16} aria-hidden="true" />Agregar tramo</button>
            )}
            {errorDia === d && <p className={own.error} role="alert">En el {DAY_LONG[d].toLowerCase()} la hora de cierre debe ser posterior a la de apertura.</p>}
          </div>
        ))}
      </div>
      {!enBarra && (
        <button type="button" className={own.guardar} onClick={() => { void guardar() }} disabled={guardando} data-testid="carta-cfg-guardar-horario">
          {guardando ? 'Guardando…' : 'Guardar horario'}
        </button>
      )}
    </section>
  )
}
