import Link from 'next/link'
import { Apple, Candy, ChevronsDown, Droplets, HeartPulse, Toilet, Wrench, Zap, type LucideIcon } from 'lucide-react'
import type { EventoPublico } from '@/lib/evento'
import { RUTA, estacionesRuta, etiquetaExtremo, trazadoRuta } from '@/lib/evento-ruta'
import type { EstacionRuta } from '@/types/evento-ruta'
import type { PuntoPublico, ServicioPunto } from '@/types/evento-puntos'
import GrillaLogos from '@/components/evento/GrillaLogos'
import LogoMarca from '@/components/evento/LogoMarca'
import { fuentesV200 } from '../fuentes'
import Celebracion from './Celebracion'
import MetaDecor from './MetaDecor'
import Pedaleo from './Pedaleo'
import PerfilRuta from './PerfilRuta'
import styles from './ruta.module.css'

/** Marcas pequeñas por punto: más de este tope se cortan y se dice cuántas faltan ("+N"). Con el "+N" son 6 casillas máx (2 filas de 3): así la tarjeta cabe entera en un móvil. */
const MAX_MARCAS_MOSAICO = 5

/** Dos paradas más cerca que esto (unidades del mapa) se encimarían: la segunda pone su número afuera del punto. */
const DISTANCIA_CERCANA = 100
const DESPLAZAMIENTO_ETIQUETA = 52

const SERVICIO: Record<ServicioPunto, { texto: string; Icono: LucideIcon }> = {
  agua:      { texto: 'Agua',      Icono: Droplets },
  isotonico: { texto: 'Isotónico', Icono: Zap },
  fruta:     { texto: 'Fruta',     Icono: Apple },
  gel:       { texto: 'Gel',       Icono: Candy },
  mecanica:  { texto: 'Mecánica',  Icono: Wrench },
  medico:    { texto: 'Médico',    Icono: HeartPulse },
  bano:      { texto: 'Baño',      Icono: Toilet },
}

/** Cuadros de la bandera de meta (4 × 2 en 44 × 30): los pares de columna+fila alternan. */
const CUADROS_META = [0, 1, 2, 3, 4, 5, 6, 7].filter(i => (i + Math.floor(i / 4)) % 2 === 0)

const kmTexto = (km: number): string => (Number.isInteger(km) ? String(km) : km.toFixed(1))

/** Si otra parada queda a menos de DISTANCIA_CERCANA, devuelve dónde poner el número (lejos de la vecina); el punto no se mueve. */
function etiquetaDesplazada(e: EstacionRuta, todas: readonly EstacionRuta[]): { x: number; y: number } | null {
  const vecina = todas
    .filter(o => o.numero !== e.numero)
    .map(o => ({ dx: e.x - o.x, dy: e.y - o.y }))
    .map(v => ({ ...v, d: Math.hypot(v.dx, v.dy) }))
    .filter(v => v.d < DISTANCIA_CERCANA)
    .sort((a, b) => a.d - b.d)[0]
  if (!vecina) return null
  // Misma posición (d = 0): se separa hacia arriba.
  const [ux, uy] = vecina.d === 0 ? [0, -1] : [vecina.dx / vecina.d, vecina.dy / vecina.d]
  return { x: ux * DESPLAZAMIENTO_ETIQUETA, y: uy * DESPLAZAMIENTO_ETIQUETA }
}

interface Props {
  evento: EventoPublico
  puntos: PuntoPublico[]
  kitHref: string
  inicioHref: string
  /** Enlace de vista previa del dueño: franja fija. */
  vistaPrevia: boolean
  creditoSlug: string
}

/** Una marca: su logo (o su nombre si no dejó logo). Con enlace propio cuenta el clic (/r/[id]); sin él, no se finge uno. */
function Estacion({ p }: { p: PuntoPublico }) {
  // La API pone la principal primera en `marcas`: el resto va en el mosaico.
  const otras = p.principal ? p.marcas.filter(m => m.empresa !== p.principal?.empresa || m.url !== p.principal?.url) : p.marcas
  const visibles = otras.slice(0, MAX_MARCAS_MOSAICO)
  const ocultas = otras.length - visibles.length
  return (
    <section id={`estacion-${p.numero}`} className={styles.estacion} aria-labelledby={`estacion-${p.numero}-t`} data-estacion={p.numero} data-km={p.km} data-testid="estacion-ruta">
      <div className={styles.fijo} data-fijo="">
      <div className={styles.tarjeta} data-tarjeta="">
        <div className={styles.cabecera}>
          <span className={styles.numero} aria-hidden="true">{p.numero}</span>
          <div>
            <p className={styles.kmTexto}>Kilómetro {kmTexto(p.km)}</p>
            <h2 id={`estacion-${p.numero}-t`} className={styles.nombre}>{p.nombre}</h2>
            <p className={styles.lugar}>{[p.lugar, p.referencia].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        {p.servicios.length > 0 && (
          <ul className={styles.servicios} aria-label="Servicios del punto">
            {p.servicios.map(s => {
              const { texto, Icono } = SERVICIO[s]
              return <li key={s}><Icono size={18} strokeWidth={2} aria-hidden="true" /><span>{texto}</span></li>
            })}
          </ul>
        )}
        {(p.principal || visibles.length > 0) && (
          <div className={styles.muro} data-testid="estacion-marcas">
            {p.principal && (
              <div className={styles.principal}>
                <LogoMarca src={p.principal.logo} nombre={p.principal.empresa} href={p.principal.url} tamano="principal" etiqueta="Presentado por" testid="logo-principal" />
              </div>
            )}
            {visibles.length > 0 && (
              <GrillaLogos className={styles.mosaico} maxMovil={3} maxEscritorio={4} testid="mosaico-marcas">
                {[
                  ...visibles.map((m, k) => <LogoMarca key={`${m.empresa}-${k}`} src={m.logo} nombre={m.empresa} href={m.url} tamano="pequeno" />),
                  ...(ocultas > 0 ? [<span key="mas" className={styles.mas} aria-label={`${ocultas} marcas más`}>+{ocultas}</span>] : []),
                ]}
              </GrillaLogos>
            )}
          </div>
        )}
      </div>
      </div>
    </section>
  )
}

/** "La Ruta": la hidratación como un viaje. El servidor pinta todo (también sirve sin JS); Pedaleo lo mueve con el scroll. */
export default function RutaVdv({ evento, puntos, kitHref, inicioHref, vistaPrevia, creditoSlug }: Props) {
  const { nombre, organizador, direccion, cifras } = evento
  const km = cifras.kilometros
  const estaciones = estacionesRuta(puntos, km)
  const trazo = trazadoRuta(RUTA.ruta)
  const salida = RUTA.ruta[0]
  const llegada = RUTA.ruta[RUTA.ruta.length - 1]
  const anuncios = puntos.map(p => `Punto ${p.numero} de ${puntos.length}: ${p.nombre}, kilómetro ${kmTexto(p.km)}`)
  const referencial = RUTA.referencial

  return (
    <div className={`${styles.sitio} ${fuentesV200} ${vistaPrevia ? styles.conFranja : ''}`} data-testid="ruta-vdv">
      {vistaPrevia && (
        <div className={styles.franja} role="status" data-testid="franja-vista-previa">VISTA PREVIA · el público ve el telón</div>
      )}
      <header className={styles.encabezado}>
        <div className={styles.cabFila}>
          <Link className={styles.logotipo} href={inicioHref} aria-label={`${nombre}, inicio`}>200K</Link>
          <span className={styles.titulo}>La Ruta</span>
          <Link href={kitHref} className={styles.btn} data-testid="cta-encabezado">Reserva tu kit</Link>
        </div>
        {puntos.length > 0 && (
          <nav className={styles.navPuntos} aria-label="Puntos de hidratación" data-testid="ruta-nav">
            <ol>
              {puntos.map(p => (
                <li key={p.numero}>
                  <a href={`#estacion-${p.numero}`} data-nav={p.numero} aria-label={`Punto ${p.numero}, kilómetro ${kmTexto(p.km)}, ${p.nombre}`}>{p.numero}</a>
                </li>
              ))}
            </ol>
          </nav>
        )}
      </header>

      <main id="viaje" className={styles.viaje} data-testid="viaje">
        <div className={styles.escenario} aria-hidden="true" data-testid="ruta-escenario">
          <div className={`${styles.cielo} ${styles.cieloDia}`} />
          <div className={`${styles.cielo} ${styles.cieloAlba}`} data-cielo="alba" />
          <div className={`${styles.cielo} ${styles.cieloOcaso}`} data-cielo="ocaso" />
          <div className={styles.escenaVida} data-vivo="">
            <div className={styles.fila}>
              <p className={styles.contador}><b data-contador="">0</b><span>km</span><small>de {kmTexto(km)}</small></p>
              {referencial && <p className={styles.pastilla}>Recorrido referencial</p>}
            </div>
            <div className={styles.mapa}>
              <svg viewBox={`-40 -40 ${RUTA.ancho + 80} ${RUTA.alto + 80}`} preserveAspectRatio="xMidYMid meet" focusable="false">
                <path className={styles.trazoFondo} d={trazo} />
                <path className={styles.trazo} d={trazo} pathLength="1" data-trazo="" />
                {estaciones.map(e => {
                  const d = etiquetaDesplazada(e, estaciones)
                  return (
                    <g key={e.numero} className={d ? `${styles.parada} ${styles.paradaCercana}` : styles.parada} transform={`translate(${e.x} ${e.y})`} data-parada-mapa={e.numero}>
                      <circle r={d ? 16 : 28} />
                      <text x={d ? d.x : 0} y={(d ? d.y : 0) + 11} textAnchor="middle">{e.numero}</text>
                    </g>
                  )
                })}
                {/* Salida y meta: son el inicio y el fin del trazo, no puntos de hidratación (sin número). */}
                <g className={styles.marca} transform={`translate(${salida[0]} ${salida[1]})`} data-marca="salida">
                  <path className={styles.mastil} d="M0 0V-78" />
                  <path className={styles.banderin} d="M0 -78L-44 -63L0 -48Z" />
                  <text x="-54" y="-56" textAnchor="end">{etiquetaExtremo('Salida', evento.salidaNombre)}</text>
                </g>
                <g className={styles.marca} transform={`translate(${llegada[0]} ${llegada[1]})`} data-marca="meta">
                  <path className={styles.mastil} d="M0 0V78" />
                  <rect className={styles.bandera} x="-44" y="40" width="44" height="30" />
                  {CUADROS_META.map(i => <rect key={i} className={styles.cuadro} x={-44 + (i % 4) * 11} y={40 + Math.floor(i / 4) * 15} width="11" height="15" />)}
                  <text x="-54" y="64" textAnchor="end">{etiquetaExtremo('Meta', evento.metaNombre)}</text>
                </g>
                <g className={styles.ciclista} transform={`translate(${salida[0]} ${salida[1]}) scale(1.6)`} data-ciclista="">
                  <g className={styles.giro} data-giro="" data-sentido="der">
                    <circle className={styles.halo} r="24" cy="-2" />
                    <circle cx="-13" cy="5" r="9" />
                    <circle cx="13" cy="5" r="9" />
                    <path d="M-13 5 L-2 5 L-6 -7 L7 -7 L13 5 M-2 5 L7 -7 M-7 -10 L-3 -10 M7 -7 L5 -12 L10 -12" />
                  </g>
                </g>
              </svg>
            </div>
            <PerfilRuta estaciones={estaciones} id="escenario" animado className={styles.perfilEscenario} salida={etiquetaExtremo('Salida', evento.salidaNombre)} meta={etiquetaExtremo('Meta', evento.metaNombre)} />
          </div>
        </div>

        <div className={styles.pasos}>
          <section className={styles.apertura} aria-labelledby="ruta-titulo" data-apertura="" data-testid="ruta-apertura">
            <p className={styles.kicker}>{organizador} presenta</p>
            <h1 id="ruta-titulo" className={styles.h1}>{kmTexto(km)} km por Margarita</h1>
            <p className={styles.lead}>La Ruta, punto por punto{puntos.length > 0 ? `: ${puntos.length} ${puntos.length === 1 ? 'parada' : 'paradas'} de hidratación` : ''}. Desliza para pedalear.</p>
            {referencial && <p className={styles.aviso} data-testid="ruta-referencial">Recorrido referencial: el trazado oficial lo confirma el organizador.</p>}
            <span className={styles.deslizar} aria-hidden="true"><ChevronsDown size={32} strokeWidth={2.2} /></span>
          </section>

          {puntos.map(p => <Estacion key={p.numero} p={p} />)}

          {/* Tramo final: el escenario sigue fijo y la bici recorre el trazo hasta su final; Pedaleo le da el alto en proporción a los km que faltan. */}
          <section className={styles.rumbo} aria-labelledby="ruta-rumbo-t" data-rumbo="" data-testid="ruta-rumbo">
            <h2 id="ruta-rumbo-t" className={styles.rumboTitulo}>Rumbo a la meta{evento.metaNombre ? ` · ${evento.metaNombre}` : ''}</h2>
          </section>

          <section className={styles.meta} aria-labelledby="ruta-meta-t" data-meta="" data-testid="ruta-meta">
            <MetaDecor />
            <h2 id="ruta-meta-t" className={styles.h1Meta}>{kmTexto(km)} km · Lo lograste</h2>
            {puntos.length > 0 && (
              <ol className={styles.resumen} aria-label="Resumen de las estaciones">
                {puntos.map(p => (
                  <li key={p.numero}>
                    <a href={`#estacion-${p.numero}`}>
                      <b>{kmTexto(p.km)}</b>
                      <span>{p.nombre}</span>
                      {p.lugar && <small>{p.lugar}</small>}
                      <svg className={styles.check} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 13.5 9 19 21 5" /></svg>
                    </a>
                  </li>
                ))}
              </ol>
            )}
            {referencial && <p className={styles.avisoMeta}>Recorrido referencial.</p>}
            <Link href={kitHref} className={styles.btn} data-testid="cta-meta">Reserva tu kit</Link>
            <Link href={inicioHref} className={styles.volver}>Volver al inicio</Link>
          </section>
        </div>
      </main>

      <p id="ruta-aviso" className={styles.soloLectores} aria-live="polite" role="status" />

      <footer className={styles.pieSitio}>
        <p><b>{organizador}</b>{direccion ? ` · ${direccion}` : ''}</p>
        <p className={styles.credito} data-testid="platform-credit">
          <a href={`https://activopos.com/?utm_source=${encodeURIComponent(creditoSlug)}&utm_medium=evento`} target="_blank" rel="noopener">
            Desarrollado por <b>ActivoPOS.com</b>
          </a>
        </p>
      </footer>

      <Celebracion />
      <Pedaleo ruta={RUTA.ruta} estaciones={estaciones} kilometros={km} anuncios={anuncios} />
    </div>
  )
}
