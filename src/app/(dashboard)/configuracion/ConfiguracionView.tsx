'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { ChevronDown, ChevronLeft, Search } from 'lucide-react'
import type { SessionUser } from '@/types'
import { HelpButton } from '@/components/help/HelpButton'
import { Input } from '@/components/ui/Input'
import { useUnsavedChanges } from '@/context/UnsavedChangesContext'
import styles from './configuracion.module.css'
import { GuardadoSeccion } from './guardado'
import {
  GRUPOS, SECCION_INICIAL, buscarAjustes, resolverSeccion, seccionesVisibles,
  type FlagsConfig, type Resultado, type SeccionId,
} from './secciones'
import { TabGeneral }         from './tabs/TabGeneral'
import { TabEmpresa }         from './tabs/TabEmpresa'
import { TabImpresion }       from './tabs/TabImpresion'
import { TabTema }            from './tabs/TabTema'
import { TabEquipo }          from './tabs/TabEquipo'
import { TabModulos }         from './tabs/TabModulos'
import { TabNotificaciones }  from './tabs/TabNotificaciones'
import { TabServicio }        from './tabs/TabServicio'
import { TabOpinion }         from './tabs/TabOpinion'
import { TabCobros }          from './tabs/TabCobros'
import { TabCobroPrecios }    from './tabs/TabCobroPrecios'
import { TabPlan }            from './tabs/TabPlan'
import { TabLanding }         from './tabs/TabLanding'
import { TabColecciones }     from './tabs/TabColecciones'
import { TabBrands }          from './tabs/TabBrands'
import { TabKit200k }         from './tabs/TabKit200k'
import { TabEvento }          from './tabs/evento/TabEvento'
import { TabEnvios }          from './tabs/TabEnvios'
import { TabCarta }           from './tabs/TabCarta'
import { TabIdentidadWeb }    from './tabs/TabIdentidadWeb'
import { TabSeoAnalitica }    from './tabs/TabSeoAnalitica'
import { TabRestaurante }     from './tabs/TabRestaurante'
import { TabKredix }          from './tabs/TabKredix'
import type { ConfigSection } from '../restaurante/GuiaPrimerosPasos'
import type { SalonSnapshot } from '@/types/restaurante'

interface ConfiguracionViewProps extends FlagsConfig {
  session: SessionUser
  /** Áreas, mesas y mobiliario del negocio; null cuando el módulo está apagado. */
  salon: SalonSnapshot | null
  /** Clases de next/font del módulo Restaurante (vacío si está apagado). */
  restauranteFontClass: string
  /** ?sec= abre esa sección dentro de Salón y cocina. */
  initialSection?: ConfigSection
}

const RESALTADO_MS = 2400
const ANCLA_INTENTOS = 20
const ANCLA_CADA_MS = 150

/**
 * Configuración ordenada por USO (secciones.ts es la fuente única): Mi negocio · Vender y cobrar · Tickets e impresión ·
 * Catálogo y carta · Salón y cocina · Equipo y accesos · Plan y sistema. Cada grupo con el color de su par en la barra
 * lateral principal. La URL (?tab=) manda: recargar, atrás y compartir abren la misma sección.
 * 1024+: menú fijo (sticky) a la izquierda. 641–1023: menú plegable arriba. ≤640: lista de entrada y sección a pantalla
 * completa con "Volver".
 */
export function ConfiguracionView({ session, salon, restauranteFontClass, initialSection, ...flags }: ConfiguracionViewProps) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const { guardNavigation } = useUnsavedChanges()

  const f: FlagsConfig = flags
  const visibles = useMemo(() => seccionesVisibles(f), [f.isCarta, f.landingSectionsEnabled, f.identidadEnabled, f.kitEnabled, f.eventoEnabled, f.restauranteEnabled, f.kredixEnabled]) // eslint-disable-line react-hooks/exhaustive-deps
  // ?tab= manda. Además de useSearchParams se escucha popstate: tras recargar, "atrás" hacia una entrada creada antes de la
  // recarga cambia la URL sin que el router vuelva a pintar (comprobado en configuracion-orden.spec.ts).
  const [tabUrl, setTabUrl] = useState<string | null>(params.get('tab'))
  useEffect(() => { setTabUrl(params.get('tab')) }, [params])
  useEffect(() => {
    const alVolver = (): void => setTabUrl(new URLSearchParams(window.location.search).get('tab'))
    window.addEventListener('popstate', alVolver)
    return () => window.removeEventListener('popstate', alVolver)
  }, [])
  const enUrl = resolverSeccion(tabUrl, f)
  const activa: SeccionId = enUrl ?? SECCION_INICIAL
  const seccion = visibles.find(s => s.id === activa) ?? visibles[0]
  const grupo = GRUPOS.find(g => g.id === seccion.grupo)

  // Móvil: sin ?tab= se ve la lista; con ?tab=, la sección. Tableta: menú plegado salvo que se abra.
  const vista: 'menu' | 'tab' = enUrl ? 'tab' : 'menu'
  const [menuAbierto, setMenuAbierto] = useState(false)
  const [q, setQ] = useState('')
  const resultados = useMemo(() => buscarAjustes(q, f), [q]) // eslint-disable-line react-hooks/exhaustive-deps
  const [ancla, setAncla] = useState<{ id: string; n: number } | null>(null)
  const contenidoRef = useRef<HTMLDivElement>(null)

  const ir = useCallback((id: SeccionId, nuevaAncla?: string): void => {
    const hacer = (): void => {
      setMenuAbierto(false)
      if (nuevaAncla) setAncla({ id: nuevaAncla, n: Date.now() })
      if (id !== activa || !enUrl) { setTabUrl(id); router.push(`${pathname}?tab=${id}`, { scroll: false }) }
      document.getElementById('main-content')?.scrollTo({ top: 0 })
    }
    // Con cambios sin guardar en la sección actual, se pide confirmación antes de salir de ella.
    if (id === activa || !guardNavigation(hacer)) hacer()
  }, [activa, enUrl, guardNavigation, pathname, router])

  const volverAlMenu = (): void => {
    const hacer = (): void => { setTabUrl(null); router.push(pathname, { scroll: false }) }
    if (!guardNavigation(hacer)) hacer()
  }

  const elegirResultado = (r: Resultado): void => {
    setQ('')
    ir(r.seccion.id, r.ajuste.ancla)
  }

  // Al saltar desde el buscador: baja hasta el cuadro del ajuste y lo resalta un momento (la sección carga sus datos al abrirse).
  useEffect(() => {
    if (!ancla) return
    let intentos = 0
    let quitar: number | undefined
    const timer = window.setInterval(() => {
      const el = contenidoRef.current?.querySelector<HTMLElement>(`[data-ajuste="${ancla.id}"]`)
      intentos += 1
      if (el) {
        window.clearInterval(timer)
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        el.setAttribute('data-resaltado', '')
        quitar = window.setTimeout(() => el.removeAttribute('data-resaltado'), RESALTADO_MS)
      } else if (intentos >= ANCLA_INTENTOS) window.clearInterval(timer)
    }, ANCLA_CADA_MS)
    return () => { window.clearInterval(timer); if (quitar) window.clearTimeout(quitar) }
  }, [ancla, activa])

  const esAdmin = session.role === 'admin' || session.role === 'super_admin'

  return (
    <div className={styles.configLayout} data-vista={vista} data-menu-abierto={menuAbierto ? '' : undefined}>
      <aside className={styles.configSidebar} aria-label="Secciones de Configuración">
        <span className={styles.configSidebarTitle}>Configuración</span>

        <div className={styles.buscador} role="search">
          <Input
            type="search"
            aria-label="Buscar un ajuste"
            placeholder="Busca un ajuste…"
            value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && resultados[0]) { e.preventDefault(); elegirResultado(resultados[0]) } if (e.key === 'Escape') setQ('') }}
            leftIcon={<Search size={16} aria-hidden="true" />}
            autoComplete="off"
            maxLength={60}
            data-testid="config-buscar"
          />
          {q.trim() !== '' && (
            <ul className={styles.resultados} aria-label="Ajustes encontrados" data-testid="config-resultados">
              {resultados.length === 0 && <li className={styles.sinResultados}>Ningún ajuste coincide.</li>}
              {resultados.map(r => (
                <li key={`${r.seccion.id}-${r.ajuste.texto}`}>
                  {/* ui-ok: fila de resultado del buscador (opción de lista, mismo patrón que el menú) */}
                  <button type="button" className={styles.resultado} data-grupo={r.seccion.grupo} onClick={() => elegirResultado(r)}>
                    <span className={styles.resultadoTexto}>{r.ajuste.texto}</span>
                    <span className={styles.resultadoDonde}>{GRUPOS.find(g => g.id === r.seccion.grupo)?.label} › {r.seccion.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Tableta: el menú se pliega en un botón con la sección actual. */}
        {/* ui-ok: disparador del menú plegable de Configuración (solo 641–1023 px) */}
        <button type="button" className={styles.menuToggle} data-grupo={seccion.grupo} aria-expanded={menuAbierto} aria-controls="config-menu"
          onClick={() => setMenuAbierto(v => !v)} data-testid="config-menu-toggle">
          <seccion.Icon size={18} aria-hidden="true" className={styles.icono} />
          <span className={styles.menuToggleTexto}>{grupo?.label} › {seccion.label}</span>
          <ChevronDown size={18} aria-hidden="true" className={styles.menuToggleFlecha} />
        </button>

        <nav id="config-menu" className={styles.menuLista} aria-label="Menú de Configuración">
          {GRUPOS.map(g => {
            const items = visibles.filter(s => s.grupo === g.id)
            if (items.length === 0) return null
            return (
              <div key={g.id} className={styles.configGroup} data-grupo={g.id}>
                <span className={styles.configGroupLabel}><span className={styles.punto} aria-hidden="true" />{g.label}</span>
                {items.map(({ id, label, Icon }) => (
                  // ui-ok: opción del menú lateral de Configuración (navegación, no un control de formulario)
                  <button
                    key={id}
                    type="button"
                    data-tab={id}
                    aria-current={id === activa && enUrl ? 'page' : id === activa ? 'true' : undefined}
                    className={`${styles.configTab} ${id === activa ? styles.configTabActive : ''}`}
                    onClick={() => ir(id)}
                  >
                    <Icon size={16} strokeWidth={2} aria-hidden="true" className={styles.icono} />
                    {label}
                  </button>
                ))}
              </div>
            )
          })}
        </nav>
      </aside>

      <div role="region" className={styles.configContent} data-grupo={seccion.grupo} data-seccion={seccion.id} aria-labelledby="config-seccion-titulo">
        {/* ui-ok: "Volver" de la vista móvil (navegación) */}
        <button type="button" className={styles.configVolver} onClick={volverAlMenu} data-testid="config-volver">
          <ChevronLeft size={20} aria-hidden="true" />Volver a Configuración
        </button>

        <header className={styles.seccionCabecera}>
          <span className={styles.seccionGrupo}><span className={styles.punto} aria-hidden="true" />{grupo?.label}</span>
          <h1 id="config-seccion-titulo" className={styles.seccionTitulo} data-testid="config-seccion-titulo">{seccion.label}</h1>
          <p className={styles.seccionDescripcion}>{seccion.descripcion}</p>
        </header>

        <div ref={contenidoRef} className={styles.seccionCuerpo}>
          <GuardadoSeccion key={seccion.id}>
            {seccion.id === 'negocio'        && <TabEmpresa businessId={session.businessId} parte="datos" />}
            {seccion.id === 'tasa'           && <TabGeneral businessId={session.businessId} partes={['tasa']} />}
            {seccion.id === 'punto-venta'    && <TabGeneral businessId={session.businessId} partes={['pos']} />}
            {seccion.id === 'cobros'         && <TabCobros businessId={session.businessId} />}
            {seccion.id === 'precios'        && <TabCobroPrecios businessId={session.businessId} parte="precios" />}
            {seccion.id === 'permisos'       && <TabGeneral businessId={session.businessId} partes={['permisos']} />}
            {seccion.id === 'impresion'      && (
              <div className={styles.pila}>
                <TabEmpresa businessId={session.businessId} parte="documento" />
                <TabImpresion businessId={session.businessId} />
              </div>
            )}
            {seccion.id === 'plantilla'      && <TabCobroPrecios businessId={session.businessId} parte="plantilla" />}
            {seccion.id === 'vitrina'        && <TabEmpresa businessId={session.businessId} parte="vitrina" horarioSemanal={!f.isCarta} />}
            {seccion.id === 'carta'          && <TabCarta />}
            {seccion.id === 'tema'           && <TabTema businessId={session.businessId} />}
            {seccion.id === 'landing'        && <TabLanding businessId={session.businessId} />}
            {seccion.id === 'colecciones'    && <TabColecciones businessId={session.businessId} />}
            {seccion.id === 'marcas'         && <TabBrands businessId={session.businessId} />}
            {seccion.id === 'envios'         && <TabEnvios businessId={session.businessId} />}
            {seccion.id === 'identidad'      && <TabIdentidadWeb businessId={session.businessId} />}
            {seccion.id === 'seo'            && <TabSeoAnalitica businessId={session.businessId} />}
            {seccion.id === 'kit200k'        && <TabKit200k businessId={session.businessId} />}
            {seccion.id === 'evento'         && <TabEvento />}
            {seccion.id === 'restaurante'    && salon && <TabRestaurante initial={salon} fontClass={restauranteFontClass} initialSection={initialSection} />}
            {seccion.id === 'equipo'         && <TabEquipo businessId={session.businessId} currentUserId={session.userId} restauranteEnabled={f.restauranteEnabled} restauranteFontClass={restauranteFontClass} />}
            {seccion.id === 'kredix'         && <TabKredix />}
            {seccion.id === 'plan'           && <TabPlan businessId={session.businessId} />}
            {seccion.id === 'modulos'        && <TabModulos businessId={session.businessId} canManageRestaurante={esAdmin} restauranteEnabled={f.restauranteEnabled} />}
            {seccion.id === 'notificaciones' && <TabNotificaciones businessId={session.businessId} />}
            {seccion.id === 'servicio'       && <TabServicio />}
            {seccion.id === 'opinion'        && <TabOpinion />}
          </GuardadoSeccion>
        </div>
      </div>
      <HelpButton module={seccion.ayuda} lifted />
    </div>
  )
}
