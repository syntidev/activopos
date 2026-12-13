import { MAPA_ALTO, MAPA_ANCHO, marcadoresRuta, trazoRuta } from './ruta'
import type { MarcaPunto, PuntoPublico, ServicioPunto } from '@/types/evento-puntos'
import styles from './landing.module.css'

/** Marcas pequeñas por punto: más de este tope se cortan y se dice cuántas faltan ("+N"). */
const MAX_MARCAS_FILA = 8

const SERVICIO: Record<ServicioPunto, string> = {
  agua: 'Agua', isotonico: 'Isotónico', fruta: 'Fruta', gel: 'Gel', mecanica: 'Mecánica', medico: 'Médico', bano: 'Baño',
}

const kmTexto = (km: number): string => (Number.isInteger(km) ? String(km) : km.toFixed(1))

/** Una marca: su logo (o su nombre si no dejó logo). Con enlace propio cuenta el clic (/r/[id]); sin él, no se finge uno. */
function Marca({ m, grande = false }: { m: MarcaPunto; grande?: boolean }) {
  const interior = m.logo
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={m.logo} alt={m.empresa} className={grande ? styles.marcaLogoGrande : styles.marcaLogo} loading="lazy" />
    : <span className={styles.marcaNombre}>{m.empresa}</span>
  return m.url
    ? <a href={m.url} target="_blank" rel="sponsored noopener" className={styles.marca} title={m.empresa}>{interior}</a>
    : <span className={styles.marca} title={m.empresa}>{interior}</span>
}

function TarjetaPunto({ p }: { p: PuntoPublico }) {
  // La API pone la principal primera en `marcas`: el resto va en la fila pequeña.
  const otras = p.principal ? p.marcas.filter(m => m.empresa !== p.principal?.empresa || m.url !== p.principal?.url) : p.marcas
  const visibles = otras.slice(0, MAX_MARCAS_FILA)
  const ocultas = otras.length - visibles.length
  return (
    <li className={styles.punto} data-testid="punto-hidratacion">
      <div className={styles.km}><b>{kmTexto(p.km)}</b><small>KM</small></div>
      <div className={styles.puntoCuerpo}>
        <h3>Punto {p.numero} · {p.nombre}</h3>
        <p>{[p.lugar, p.referencia].filter(Boolean).join(' · ')}</p>
        {p.servicios.length > 0 && (
          <ul className={styles.servicios} aria-label="Servicios del punto">
            {p.servicios.map(s => <li key={s}>{SERVICIO[s]}</li>)}
          </ul>
        )}
      </div>
      {(p.principal || visibles.length > 0) && (
        <div className={styles.marcas} data-testid="punto-marcas">
          {p.principal && (
            <div className={styles.marcaPrincipal}>
              <span>Presentado por</span>
              <Marca m={p.principal} grande />
            </div>
          )}
          {visibles.length > 0 && (
            <ul className={styles.marcasFila}>
              {visibles.map((m, i) => <li key={`${m.empresa}-${i}`}><Marca m={m} /></li>)}
              {ocultas > 0 && <li className={styles.marcasMas} aria-label={`${ocultas} marcas más`}>+{ocultas}</li>}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}

/**
 * Puntos de hidratación: mapa esquemático de la ruta (cada punto en su km real) y una tarjeta por punto.
 * INFORMATIVO para el ciclista: sin llamados a comprar; las marcas que salen son las que el organizador autorizó.
 */
export function Hidratacion({ puntos, kilometros }: { puntos: PuntoPublico[]; kilometros: number }) {
  if (puntos.length === 0) return null
  const marcadores = marcadoresRuta(puntos, kilometros)
  return (
    <section id="hidratacion" className={styles.seccion} data-testid="seccion-hidratacion">
      <h2 className={styles.h2}>Puntos de hidratación</h2>
      <p className={styles.sub}>{puntos.length} {puntos.length === 1 ? 'parada' : 'paradas'} en {kmTexto(kilometros)} km. Planifica tu carrera y conoce quién te espera en cada punto.</p>
      <div className={styles.ruta} data-testid="mapa-ruta">
        <svg viewBox={`0 0 ${MAPA_ANCHO} ${MAPA_ALTO}`} role="img" aria-label={`Ruta de ${kmTexto(kilometros)} kilómetros con ${puntos.length} puntos de hidratación`}>
          <path className={styles.rutaTrazo} d={trazoRuta()} />
          {marcadores.map(m => (
            <g key={m.numero} data-km={m.km}>
              <circle className={styles.rutaMarca} cx={m.x} cy={m.y} r="7.5" />
              <text className={styles.rutaNumero} x={m.x} y={m.y + 3.2} textAnchor="middle">{m.numero}</text>
            </g>
          ))}
        </svg>
        <p className={styles.rutaExtremos}><span>Salida · km 0</span><span>Meta · km {kmTexto(kilometros)}</span></p>
      </div>
      <ol className={styles.puntos}>
        {puntos.map(p => <TarjetaPunto key={p.numero} p={p} />)}
      </ol>
    </section>
  )
}
