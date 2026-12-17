'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Check, ListChecks } from 'lucide-react'
import { callApi } from '@/lib/restaurante-client'
import type { GuideDTO } from '@/types/restaurante'
import styles from './guia.module.css'

/** Pantallas de Configurar › Restaurante a las que lleva un paso. "categorias" = Puntos de preparación, bajando a «¿A dónde va cada categoría?». */
export type ConfigSection = 'salon' | 'modificadores' | 'puntos' | 'categorias'

interface Step { key: keyof GuideDTO; title: string; cta: string; section: ConfigSection | null; href: string }

const CONFIG = '/configuracion?tab=restaurante&sec='
const STEPS: readonly Step[] = [
  { key: 'areas_tables', title: 'Crea tus áreas y mesas.',                                            cta: 'Crear áreas y mesas',       section: 'salon',      href: `${CONFIG}salon` },
  { key: 'stations',     title: 'Crea los puntos de preparación (ej.: Cocina, Sándwiches, Barra).',   cta: 'Crear puntos de preparación', section: 'puntos',     href: `${CONFIG}puntos` },
  { key: 'routing',      title: 'Dile al sistema qué categoría va a cada punto.',                     cta: 'Elegir a dónde va cada categoría', section: 'categorias', href: `${CONFIG}categorias` },
  { key: 'users',        title: 'Crea los usuarios: mesoneros y cocina.',                             cta: 'Crear usuarios',            section: null,         href: '/configuracion?tab=equipo' },
  { key: 'test_order',   title: 'Haz un pedido de prueba y envíalo.',                                 cta: 'Ir al salón',               section: null,         href: '/restaurante/mesas' },
]
const REFRESH_MS = 10_000

interface Props {
  /** Dentro de Configurar los pasos 1 a 3 cambian de sección sin recargar; en el salón llevan a la pantalla con un enlace. */
  onSection?: (section: ConfigSection) => void
}

/**
 * "Para empezar a usar el salón": 5 pasos que se marcan solos según los datos reales del negocio (GET /api/restaurante/guia).
 * Desaparece cuando los 5 están listos y se puede volver a abrir con "Ver guía". Solo la ve el administrador (la API lo exige).
 */
export function GuiaPrimerosPasos({ onSection }: Props) {
  const [guide, setGuide] = useState<GuideDTO | null>(null)
  const [reopened, setReopened] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    const res = await callApi<{ guide: GuideDTO }>('/api/restaurante/guia', 'GET')
    if (res.ok) setGuide(res.data.guide)
  }, [])

  useEffect(() => {
    void load()
    const id = window.setInterval(() => { if (!document.hidden) void load() }, REFRESH_MS)
    const onFocus = (): void => { void load() }
    window.addEventListener('focus', onFocus)
    return () => { window.clearInterval(id); window.removeEventListener('focus', onFocus) }
  }, [load])

  if (guide === null) return null
  const done = STEPS.filter(s => guide[s.key]).length
  const allDone = done === STEPS.length

  if (allDone && !reopened) {
    return <div className={styles.reopen}><button type="button" className={styles.ghost} onClick={() => setReopened(true)}><ListChecks size={18} aria-hidden="true" />Ver guía</button></div>
  }

  return (
    <section className={styles.card} aria-labelledby="rs-guia">
      <header className={styles.head}>
        <h2 id="rs-guia" className={styles.title}>Para empezar a usar el salón</h2>
        <span className={styles.count} role="status">{done} de {STEPS.length}</span>
        {allDone && <button type="button" className={styles.ghost} onClick={() => setReopened(false)}>Cerrar guía</button>}
      </header>
      {allDone && <p className={styles.ok}>Todo listo. Ya puedes atender mesas.</p>}
      <ol className={styles.steps}>
        {STEPS.map((s, i) => {
          const ok = guide[s.key]
          return (
            <li key={s.key} className={`${styles.step} ${ok ? styles.stepDone : ''}`}>
              <span className={styles.mark} aria-hidden="true">{ok ? <Check size={18} /> : i + 1}</span>
              <span className={styles.text}>{s.title}<span className={styles.sr}>{ok ? ' Hecho.' : ' Falta.'}</span></span>
              {onSection && s.section !== null
                ? <button type="button" className={ok ? styles.ghost : styles.go} onClick={() => onSection(s.section as ConfigSection)}>{ok ? 'Revisar' : s.cta}</button>
                : <Link href={s.href} className={ok ? styles.ghost : styles.go}>{ok ? 'Revisar' : s.cta}</Link>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
