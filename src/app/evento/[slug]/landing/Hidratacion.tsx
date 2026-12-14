import Link from 'next/link'
import { RUTA, estacionesRuta, etiquetaExtremo } from '@/lib/evento-ruta'
import type { PuntoPublico } from '@/types/evento-puntos'
import PerfilRuta from '../ruta/PerfilRuta'
import styles from './landing.module.css'

const kmTexto = (km: number): string => (Number.isInteger(km) ? String(km) : km.toFixed(1))

/**
 * Adelanto de La Ruta: perfil de elevación en miniatura con los puntos en su km real y el botón que lleva a recorrerla.
 * INFORMATIVO: sin llamados a comprar. Las tarjetas y las marcas de cada punto viven en /ruta.
 */
export function Hidratacion({ puntos, kilometros, rutaHref, salida = null, meta = null }: { puntos: PuntoPublico[]; kilometros: number; rutaHref: string; salida?: string | null; meta?: string | null }) {
  if (puntos.length === 0) return null
  const estaciones = estacionesRuta(puntos, kilometros)
  return (
    <section id="hidratacion" className={styles.seccion} data-testid="seccion-hidratacion">
      <h2 className={styles.h2}>Puntos de hidratación</h2>
      <p className={styles.sub}>{puntos.length} {puntos.length === 1 ? 'parada' : 'paradas'} en {kmTexto(kilometros)} km. Recorre la ruta punto por punto y conoce quién te espera en cada uno.</p>
      <div className={styles.adelanto} data-testid="mapa-ruta" role="img" aria-label={`Perfil de la ruta de ${kmTexto(kilometros)} kilómetros con ${puntos.length} puntos de hidratación`}>
        <PerfilRuta estaciones={estaciones} id="landing" salida={etiquetaExtremo('Salida', salida)} meta={etiquetaExtremo('Meta', meta)} />
        <p className={styles.adelantoExtremos}><span>Salida · km 0</span><span>Meta · km {kmTexto(kilometros)}</span></p>
        {RUTA.referencial && <p className={styles.referencial} data-testid="ruta-referencial-adelanto">Recorrido referencial</p>}
      </div>
      <Link href={rutaHref} className={styles.btn} data-testid="cta-ruta">Recorre la ruta →</Link>
    </section>
  )
}
