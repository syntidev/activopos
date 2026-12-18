import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import CapturaApp from '@/components/marketing/shared/CapturaApp'
import { ICONO_NOVEDAD } from '@/components/marketing/shared/iconoNovedad'
import { RESTAURANTE_CAPTURAS, RESTAURANTE_NOTA_PLAN, RESTAURANTE_PUNTOS } from '@/lib/landing-novedades'
import styles from './RestaurantesSection.module.css'

/**
 * Para restaurantes y cafés: Modo Caja, Modo mesero en tableta, Cocina en pantalla, Antonio, Opinión del cliente, ticket y
 * comprobante. Bloque Sand a todo el ancho. Capturas reales (un café de demostración): en escritorio la caja grande y debajo
 * la tableta del mesero y la opinión; en teléfono, una fila deslizable de capturas de teléfono.
 */
export default function RestaurantesSection() {
  const { caja, mesero, opinion } = RESTAURANTE_CAPTURAS
  return (
    <section className={styles.section} aria-labelledby="restaurantes-titulo" data-testid="landing-restaurantes" id="restaurantes">
      <div className={styles.container}>
        <div className={styles.head}>
          <h2 id="restaurantes-titulo" className={styles.title}>Para restaurantes y cafés: salón, cocina y caja en la misma cuenta.</h2>
          <p className={styles.subtitle}>El mesero toma el pedido en la tableta, la cocina lo recibe y la caja cobra. Cada quien ve lo suyo.</p>
        </div>

        {/* Escritorio y tableta */}
        <div className={styles.galeria} data-reveal>
          <figure className={styles.principal}>
            <CapturaApp captura={caja} modo="escritorio" className={styles.captura} sizes="(min-width: 1200px) 1080px, 90vw" />
            <figcaption className={styles.pie}>Modo Caja: las cuentas abiertas de hoy, por mesa o por nombre.</figcaption>
          </figure>
          <figure className={styles.mesero}>
            <CapturaApp captura={mesero} modo="escritorio" className={styles.captura} sizes="(min-width: 1200px) 700px, 60vw" />
            <figcaption className={styles.pie}>Modo mesero en tableta, con Antonio recordando lo que toca en la mesa.</figcaption>
          </figure>
          <figure className={styles.opinion}>
            <CapturaApp captura={opinion} modo="telefono" className={`${styles.captura} ${styles.capturaTelefono}`} sizes="(min-width: 1200px) 350px, 30vw" />
            <figcaption className={styles.pie}>Lo que ve tu cliente al escanear el QR del ticket.</figcaption>
          </figure>
        </div>

        {/* Teléfono: fila deslizable */}
        <div className={styles.riel} role="list" tabIndex={0} aria-label="Capturas del modo restaurante en el teléfono">
          {[
            { c: caja, t: 'Modo Caja' },
            { c: mesero, t: 'Modo mesero' },
            { c: opinion, t: 'Opinión del cliente' },
          ].map(({ c, t }) => (
            <figure key={t} className={styles.rielItem} role="listitem">
              <CapturaApp captura={c} modo="telefono" className={`${styles.captura} ${styles.capturaTelefono}`} sizes="240px" />
              <figcaption className={styles.pie}>{t}</figcaption>
            </figure>
          ))}
        </div>

        <ul className={styles.puntos}>
          {RESTAURANTE_PUNTOS.map(p => {
            const Icono = ICONO_NOVEDAD[p.icono]
            return (
              <li key={p.titulo} className={styles.punto}>
                <span className={styles.icono} aria-hidden="true"><Icono size={18} strokeWidth={2} /></span>
                <h3 className={styles.puntoTitulo}>{p.titulo}</h3>
                <p className={styles.puntoTexto}>{p.texto}</p>
              </li>
            )
          })}
        </ul>

        <p className={styles.nota}>
          {RESTAURANTE_NOTA_PLAN}{' '}
          <Link href="/planes#cocina" className={styles.enlace}>
            Ver planes <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </p>
      </div>
    </section>
  )
}
