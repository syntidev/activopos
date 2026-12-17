'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, BellRing, ConciergeBell, Lightbulb, MessageSquareWarning, PackageMinus, Sparkles, Timer, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui'
import type { TipoAviso } from '@/lib/servicio/avisos'
import { nombreVisible, v } from '@/lib/servicio/asistente'
import type { AvisosDuenoDTO } from '@/types/servicio'
import s from './AvisosDueno.module.css'

const ICONO: Record<TipoAviso, LucideIcon> = {
  opiniones: MessageSquareWarning, cuentas: Timer, stock: PackageMinus, ritual: BellRing, sugerida: Sparkles,
}

/** Descartes del día en este navegador (comodidad por persona: si se pierde, el aviso vuelve a salir; nunca se rompe nada). */
const CLAVE = 'antonio-dueno-descartes'
function leerDescartes(dia: string): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(CLAVE) ?? 'null') as { dia?: string; ids?: unknown } | null
    return raw?.dia === dia && Array.isArray(raw.ids) ? raw.ids.filter((x): x is string => typeof x === 'string') : []
  } catch { return [] }
}
function guardarDescartes(dia: string, ids: string[]): void {
  try { window.localStorage.setItem(CLAVE, JSON.stringify({ dia, ids })) } catch { /* sin almacenamiento: vale solo esta vista */ }
}

/**
 * El asistente para el dueño (F5), en Escritorio y Tu Día: hasta 3 avisos del día sacados de datos reales (cada uno lleva a su
 * pantalla) y un consejo de uso de ActivoPOS. Cada uno se descarta por hoy; los consejos se apagan desde aquí o en
 * Configuración › Servicio. A cajero y mesero la API les responde 403 y aquí no se pinta nada.
 */
export function AvisosDueno() {
  const [datos, setDatos] = useState<AvisosDuenoDTO | null>(null)
  const [descartes, setDescartes] = useState<string[]>([])

  useEffect(() => {
    let vigente = true
    fetch('/api/servicio/avisos', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() as Promise<AvisosDuenoDTO> : null))
      .then(d => { if (d && vigente) { setDatos(d); setDescartes(leerDescartes(d.dia)) } })
      .catch(() => { /* sin red: no hay avisos, el panel sigue */ })
    return () => { vigente = false }
  }, [])

  if (!datos) return null
  const descartar = (id: string): void => {
    const ids = [...descartes, id]
    setDescartes(ids)
    guardarDescartes(datos.dia, ids)
  }
  const apagarTips = (): void => {
    setDatos(d => (d ? { ...d, tip: null } : d))
    void fetch('/api/servicio/avisos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tips_sistema: false }) })
      .catch(() => { /* sin red: vuelve a salir mañana; se apaga también en Configuración › Servicio */ })
  }

  const avisos = datos.avisos.filter(a => !descartes.includes(a.id))
  const tip = datos.tip && !descartes.includes(`tip:${datos.tip.id}`) ? datos.tip : null
  if (avisos.length === 0 && !tip) return null

  return (
    <section className={s.card} aria-labelledby="antonio-dueno-titulo" data-testid="antonio-dueno">
      <header className={s.cabeza}>
        <span className={s.avatar} aria-hidden="true"><ConciergeBell size={18} /></span>
        <div className={s.quien}>
          <h2 id="antonio-dueno-titulo" className={s.titulo} data-trato={datos.asistente.trato}>{nombreVisible(datos.asistente)}</h2>
          <p className={s.sub}>{avisos.length > 0 ? v(datos.asistente, 'Lo que vale la pena mirar hoy', 'Lo que conviene revisar hoy') : v(datos.asistente, 'Un consejo para hoy', 'Un consejo para usted hoy')}</p>
        </div>
      </header>

      {avisos.length > 0 && (
        <ul className={s.lista}>
          {avisos.map(a => {
            const Icono = ICONO[a.tipo]
            return (
              <li key={a.id} className={s.aviso} data-testid="antonio-aviso" data-tipo={a.tipo}>
                <span className={`${s.icono} ${s[`i_${a.tipo}`]}`} aria-hidden="true"><Icono size={18} /></span>
                <div className={s.texto}>
                  <p className={s.avisoTitulo}>{a.titulo}</p>
                  <p className={s.detalle}>{a.detalle}</p>
                  <Link href={a.href} className={s.enlace} data-testid="antonio-aviso-ir">
                    {a.accion} <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                </div>
                <Button variant="ghost" size="md" className={s.cerrar} aria-label={`Descartar por hoy: ${a.titulo}`} onClick={() => descartar(a.id)} data-testid="antonio-aviso-descartar">
                  <X size={18} aria-hidden="true" />
                </Button>
              </li>
            )
          })}
        </ul>
      )}

      {tip && (
        <div className={s.tip} data-testid="antonio-tip" data-tip={tip.id}>
          <span className={`${s.icono} ${s.i_tip}`} aria-hidden="true"><Lightbulb size={18} /></span>
          <div className={s.texto}>
            <p className={s.detalle}>{tip.texto}</p>
            <div className={s.tipAcciones}>
              <Link href={tip.href} className={s.enlace}>{tip.accion} <ArrowRight size={14} aria-hidden="true" /></Link>
              <Button variant="ghost" size="sm" onClick={apagarTips} data-testid="antonio-tip-apagar">No mostrar consejos</Button>
            </div>
          </div>
          <Button variant="ghost" size="md" className={s.cerrar} aria-label="Descartar el consejo por hoy" onClick={() => descartar(`tip:${tip.id}`)} data-testid="antonio-tip-descartar">
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
      )}
    </section>
  )
}
