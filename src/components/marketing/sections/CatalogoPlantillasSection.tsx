import CapturaApp from '@/components/marketing/shared/CapturaApp'
import { ICONO_NOVEDAD } from '@/components/marketing/shared/iconoNovedad'
import { CATALOGO_EXTRAS, CATALOGO_NOTA_PLAN, PLANTILLAS } from '@/lib/landing-novedades'
import styles from './CatalogoPlantillasSection.module.css'

/**
 * Tu catálogo, tu estilo: plantillas Premium, Clásica y Carta con capturas reales, más un solo enlace, dominio propio,
 * precios en $ con total en Bs y QR. Bento de 3 celdas exactas en escritorio (Premium ancha, Clásica ancha, Carta alta);
 * fila deslizable de capturas de teléfono por debajo de 768 px.
 */
export default function CatalogoPlantillasSection() {
  const [premium, clasica, carta] = PLANTILLAS
  return (
    <section className={styles.section} aria-labelledby="catalogo-titulo" data-testid="landing-catalogo">
      <div className={styles.container}>
        <div className={styles.head}>
          <h2 id="catalogo-titulo" className={styles.title}>Tu catálogo, con la cara de tu negocio.</h2>
          <p className={styles.subtitle}>Tres plantillas conectadas a tu inventario. Tu cliente arma el pedido y te llega listo.</p>
        </div>

        <div className={styles.bento} data-reveal>
          {[premium, clasica].map(p => (
            <figure key={p.clave} className={`${styles.celda} ${styles[`celda_${p.clave}`]}`}>
              <CapturaApp captura={p.captura} modo="escritorio" className={styles.captura} sizes="(min-width: 1200px) 720px, 60vw" />
              <figcaption className={styles.pie}>
                <strong className={styles.nombre}>{p.nombre}</strong>
                <span className={styles.texto}>{p.texto}</span>
              </figcaption>
            </figure>
          ))}
          <figure className={`${styles.celda} ${styles.celda_carta}`}>
            <CapturaApp captura={carta.captura} modo="telefono" className={`${styles.captura} ${styles.capturaAlta}`} sizes="(min-width: 1200px) 360px, 30vw" />
            <figcaption className={styles.pie}>
              <strong className={styles.nombre}>{carta.nombre}</strong>
              <span className={styles.texto}>{carta.texto}</span>
            </figcaption>
          </figure>
        </div>

        <div className={styles.riel} role="list" tabIndex={0} aria-label="Plantillas del catálogo en el teléfono">
          {PLANTILLAS.map(p => (
            <figure key={p.clave} className={styles.rielItem} role="listitem">
              <CapturaApp captura={p.captura} modo="telefono" className={`${styles.captura} ${styles.capturaRiel}`} sizes="240px" />
              <figcaption className={styles.pie}>
                <strong className={styles.nombre}>{p.nombre}</strong>
                <span className={styles.texto}>{p.texto}</span>
              </figcaption>
            </figure>
          ))}
        </div>

        <ul className={styles.extras}>
          {CATALOGO_EXTRAS.map(e => {
            const Icono = ICONO_NOVEDAD[e.icono]
            return (
              <li key={e.titulo} className={styles.extra}>
                <span className={styles.icono} aria-hidden="true"><Icono size={18} strokeWidth={2} /></span>
                <div>
                  <h3 className={styles.extraTitulo}>{e.titulo}</h3>
                  <p className={styles.extraTexto}>{e.texto}</p>
                </div>
              </li>
            )
          })}
        </ul>
        <p className={styles.nota}>{CATALOGO_NOTA_PLAN}</p>
      </div>
    </section>
  )
}
