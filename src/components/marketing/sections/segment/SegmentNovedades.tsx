import CapturaApp from '@/components/marketing/shared/CapturaApp'
import { ICONO_NOVEDAD } from '@/components/marketing/shared/iconoNovedad'
import {
  CATALOGO_NOTA_PLAN, COBRO_CAPTURA, COBRO_PUNTOS, PLANTILLAS, RESTAURANTE_CAPTURAS, RESTAURANTE_NOTA_PLAN, RESTAURANTE_PUNTOS, variantePara,
} from '@/lib/landing-novedades'
import type { CapturaApp as Captura, PuntoNovedad, VarianteSegmento } from '@/types/landing-novedades'
import type { SegmentMode } from '@/types/marketing'
import styles from './SegmentNovedades.module.css'

interface Bloque { titulo: string; capturas: Array<{ c: Captura; t: string }>; puntos: PuntoNovedad[]; nota: string }

const [premium, clasica, carta] = PLANTILLAS

/** Lo que cada tipo de negocio ve: comida → salón, cocina y carta; tienda → cobro y catálogo; servicio → cobro y crédito. */
function bloque(v: VarianteSegmento, nombre: string): Bloque {
  if (v === 'comida') {
    return {
      titulo: `Hecho para el ritmo de tu ${nombre.toLowerCase()}`,
      capturas: [
        { c: RESTAURANTE_CAPTURAS.caja, t: 'Modo Caja' },
        { c: RESTAURANTE_CAPTURAS.mesero, t: 'Modo mesero en tableta' },
        { c: carta.captura, t: 'Plantilla Carta' },
      ],
      puntos: RESTAURANTE_PUNTOS,
      nota: RESTAURANTE_NOTA_PLAN,
    }
  }
  if (v === 'tienda') {
    return {
      titulo: 'Cobra como cobra Venezuela y vende también por tu catálogo',
      capturas: [
        { c: COBRO_CAPTURA, t: 'Pago mixto con descuento por divisa' },
        { c: premium.captura, t: 'Catálogo Premium' },
        { c: clasica.captura, t: 'Catálogo Clásico' },
      ],
      puntos: COBRO_PUNTOS,
      nota: CATALOGO_NOTA_PLAN,
    }
  }
  return {
    titulo: 'Cobra como cobra Venezuela',
    capturas: [{ c: COBRO_CAPTURA, t: 'Pago mixto con descuento por divisa' }],
    puntos: COBRO_PUNTOS,
    nota: '',
  }
}

export default function SegmentNovedades({ slug, mode, segmentName }: { slug: string; mode: SegmentMode; segmentName: string }) {
  const b = bloque(variantePara(slug, mode), segmentName)
  return (
    <section className={styles.section} aria-labelledby="seg-novedades-titulo" data-testid="segmento-novedades">
      <div className={styles.inner}>
        <h2 id="seg-novedades-titulo" className={styles.title}>{b.titulo}</h2>
        <div className={`${styles.capturas} ${b.capturas.length === 1 ? styles.capturasUna : ''}`} role="list" tabIndex={0} aria-label="Capturas de la app">
          {b.capturas.map(({ c, t }) => (
            <figure key={t} className={styles.item} role="listitem">
              <CapturaApp captura={c} modo="telefono" className={styles.captura} sizes="(min-width: 768px) 300px, 240px" />
              <figcaption className={styles.pie}>{t}</figcaption>
            </figure>
          ))}
        </div>
        <ul className={styles.puntos}>
          {b.puntos.map(p => {
            const Icono = ICONO_NOVEDAD[p.icono]
            return (
              <li key={p.titulo} className={styles.punto}>
                <span className={styles.icono} aria-hidden="true"><Icono size={18} strokeWidth={2} /></span>
                <div>
                  <h3 className={styles.puntoTitulo}>{p.titulo}</h3>
                  <p className={styles.puntoTexto}>{p.texto}</p>
                </div>
              </li>
            )
          })}
        </ul>
        {b.nota && <p className={styles.nota}>{b.nota}</p>}
      </div>
    </section>
  )
}
