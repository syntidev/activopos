import { currentCustomDomain } from '@/lib/catalog-links-server'
import { patrociniosVisibles } from '@/lib/patrocinios'
import type { Ubicacion } from '@/lib/patrocinios-reglas'
import type { PatrocinadorPublico } from '@/types/patrocinios'
import styles from './Patrocinantes.module.css'

/** Misma fuente que la API pública: quien no está al día no sale. Nunca se filtra en el cliente. */
export function cargarPatrocinantes(eventoId: number | null, slug: string, ubicacion: Ubicacion): Promise<PatrocinadorPublico[]> {
  if (eventoId === null) return Promise.resolve([])
  const base = currentCustomDomain()?.kind === 'evento' ? '' : `/evento/${slug}`
  return patrociniosVisibles(eventoId, ubicacion, undefined, base)
}

/** Cuadro de un patrocinante. El tamaño lo da su paquete; sin logo se dibuja el nombre (ADR-7). */
export function CuadroPatrocinante({ p }: { p: PatrocinadorPublico }) {
  const contenido = (
    <>
      <span className={styles.marco}>
        {p.logo
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={p.logo} alt={p.empresa} className={styles.logo} loading="lazy" />
          : <span className={styles.nombreMarco}>{p.empresa}</span>}
      </span>
      {p.tamano !== 'pequeno' && p.logo && <span className={styles.nombre}>{p.empresa}</span>}
      {p.frase && <span className={styles.frase}>{p.frase}</span>}
      {p.tamano === 'grande' && p.url && <span className={styles.boton}>Visitar</span>}
    </>
  )
  const clase = `${styles.cuadro} ${styles[p.tamano]}`
  return p.url
    // <a> normal: /r/<id> redirige fuera del sitio y no debe precargarse.
    ? <a className={clase} href={p.url} target="_blank" rel="sponsored noopener" data-testid="cuadro-patrocinante">{contenido}</a>
    : <div className={clase} data-testid="cuadro-patrocinante">{contenido}</div>
}

/** Franja con título. Sin patrocinantes no deja hueco. */
export function FranjaPatrocinantes({ titulo, lista, testid }: { titulo: string; lista: PatrocinadorPublico[]; testid: string }) {
  if (lista.length === 0) return null
  return (
    <section className={styles.franja} data-testid={testid}>
      <h2 className={styles.titulo}>{titulo}</h2>
      <div className={styles.fila}>
        {lista.map(p => <CuadroPatrocinante key={p.id} p={p} />)}
      </div>
    </section>
  )
}
