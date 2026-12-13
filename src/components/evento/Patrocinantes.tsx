import { currentCustomDomain } from '@/lib/catalog-links-server'
import { patrociniosVisibles } from '@/lib/patrocinios'
import type { Ubicacion } from '@/lib/patrocinios-reglas'
import type { PatrocinadorPublico } from '@/types/patrocinios'
import GrillaLogos from './GrillaLogos'
import LogoMarca, { type TamanoLogo } from './LogoMarca'
import styles from './Patrocinantes.module.css'

/** Misma fuente que la API pública: quien no está al día no sale. Nunca se filtra en el cliente. */
export function cargarPatrocinantes(eventoId: number | null, slug: string, ubicacion: Ubicacion): Promise<PatrocinadorPublico[]> {
  if (eventoId === null) return Promise.resolve([])
  const base = currentCustomDomain()?.kind === 'evento' ? '' : `/evento/${slug}`
  return patrociniosVisibles(eventoId, ubicacion, undefined, base)
}

const TAMANO: Record<PatrocinadorPublico['tamano'], TamanoLogo> = { grande: 'principal', mediano: 'mediano', pequeno: 'pequeno' }

/** Cuadro de un patrocinante. El tamaño lo da su paquete; sin logo se dibuja el nombre (ADR-7). El logo va siempre por LogoMarca. */
export function CuadroPatrocinante({ p }: { p: PatrocinadorPublico }) {
  return (
    <div className={`${styles.celda} ${styles[p.tamano]}`}>
      <LogoMarca src={p.logo} nombre={p.empresa} href={p.url} tamano={TAMANO[p.tamano]} testid="cuadro-patrocinante" />
      {p.tamano !== 'pequeno' && p.logo && <span className={styles.nombre}>{p.empresa}</span>}
      {p.frase && <span className={styles.frase}>{p.frase}</span>}
      {p.tamano === 'grande' && p.url && <span className={styles.boton}>Visitar</span>}
    </div>
  )
}

/** Franja con título. Sin patrocinantes no deja hueco. Los paquetes chicos se agrupan en grilla (3 por fila en móvil) en vez de una columna larga. */
export function FranjaPatrocinantes({ titulo, lista, testid }: { titulo: string; lista: PatrocinadorPublico[]; testid: string }) {
  if (lista.length === 0) return null
  const grande = lista[0].tamano === 'grande'
  const chico = lista[0].tamano === 'pequeno'
  return (
    <section className={styles.franja} data-testid={testid}>
      <h2 className={styles.titulo}>{titulo}</h2>
      {grande
        ? <div className={styles.destacados}>{lista.map(p => <CuadroPatrocinante key={p.id} p={p} />)}</div>
        : (
          <GrillaLogos maxMovil={chico ? 3 : 2} maxEscritorio={chico ? 6 : 4}>
            {lista.map(p => <CuadroPatrocinante key={p.id} p={p} />)}
          </GrillaLogos>
        )}
    </section>
  )
}
