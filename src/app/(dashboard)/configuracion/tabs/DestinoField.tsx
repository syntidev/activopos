'use client'

import { useEffect, useId, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Input } from '@/components/ui/Input'
import { destinoHref, leerDestino, type Destino, type DestinoMarca, type DestinoTipo } from '@/lib/catalog-destino'
import { deportesDeProductos } from '@/lib/catalog-deportes'
import { subcategoryChips, subcategoryKey } from '@/lib/subcategory'
import styles from '../configuracion.module.css'

interface Categoria { id: number; name: string }
interface Marca extends DestinoMarca { visible: boolean }
interface Producto { category_id: number | null; subcategory: string | null; description: string | null; catalog_visibility: string }

export interface Destinos {
  slug:       string
  categorias: Categoria[]
  marcas:     Marca[]
  productos:  Producto[]
}

const TIPOS: { value: DestinoTipo; label: string }[] = [
  { value: '',          label: 'Sin enlace (sin botón)' },
  { value: 'categoria', label: 'Una categoría' },
  { value: 'marca',     label: 'Una marca' },
  { value: 'deporte',   label: 'Un deporte' },
  { value: 'busqueda',  label: 'Una búsqueda' },
  { value: 'libre',     label: 'Link libre' },
]

async function pedir<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return res.json() as Promise<T>
}

/** Una sola carga para los tres selectores del hero. null = cargando; false = falló. */
export function useDestinos(activo: boolean): Destinos | null | false {
  const [data, setData] = useState<Destinos | null | false>(null)
  useEffect(() => {
    if (!activo) return
    Promise.all([
      pedir<{ catalog: { catalog_slug: string | null } }>('/api/config/catalog'),
      pedir<{ categories: Categoria[] }>('/api/categories'),
      pedir<{ brands: Marca[] }>('/api/brands'),
      pedir<{ products: Producto[] }>('/api/products'),
    ])
      .then(([c, cat, b, p]) => setData(c.catalog.catalog_slug
        ? { slug: c.catalog.catalog_slug, categorias: cat.categories, marcas: b.brands.filter(m => m.visible), productos: p.products.filter(x => x.catalog_visibility !== 'hidden') }
        : false))
      .catch((error: unknown) => {
        console.error('[hero] no se pudieron cargar los destinos', error)
        setData(false)
      })
  }, [activo])
  return data
}

interface Opcion { value: string; label: string }

interface SelectProps {
  label:    string
  value:    string
  options:  Opcion[]
  onChange: (v: string) => void
}

function Select({ label, value, options, onChange }: SelectProps) {
  const id = useId()
  return (
    <div className={styles.fieldGroup}>
      <label className={styles.label} htmlFor={id}>{label}</label>
      <select id={id} className={styles.select} value={value} onChange={e => onChange(e.target.value)}>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  )
}

/** Un valor guardado que ya no existe (categoría renombrada) sigue visible en la lista. */
function conActual(opciones: Opcion[], actual: string, vacio: string): Opcion[] {
  const lista = [{ value: '', label: vacio }, ...opciones]
  return !actual || lista.some(o => o.value === actual) ? lista : [...lista, { value: actual, label: `${actual} (ya no existe)` }]
}

interface DestinoFieldProps {
  data:     Destinos | null | false
  value:    string
  onChange: (href: string) => void
}

export function DestinoField({ data, value, onChange }: DestinoFieldProps) {
  // Lo elegido a mano manda; mientras no se toque, sale del link guardado.
  const [elegido, setElegido] = useState<Destino | null>(null)

  if (data === null) return <p className={styles.destinoNota} role="status">Cargando destinos…</p>
  // Sin las listas no se esconde el campo: se puede seguir escribiendo el link.
  if (data === false) {
    return <Input label="Link" value={value} onChange={e => onChange(e.target.value)} hint="No se pudieron cargar las listas; escribe el link." maxLength={500} />
  }

  const { slug, categorias, marcas, productos } = data
  const d = elegido ?? leerDestino(slug, value, marcas)
  const cambiar = (nuevo: Destino) => { setElegido(nuevo); onChange(destinoHref(slug, nuevo, marcas)) }
  const elegirValor = (valor: string) => cambiar({ ...d, valor, sub: '' })

  const categoriaId = categorias.find(c => c.name === d.valor)?.id
  const subs = d.tipo === 'categoria' && categoriaId !== undefined
    ? subcategoryChips(productos.filter(p => p.category_id === categoriaId).map(p => p.subcategory))
    : []
  const subActual = d.sub ? subs.find(s => s.key === subcategoryKey(d.sub))?.label ?? d.sub : ''
  // Solo deportes con productos: elegir uno vacío publicaría una tarjeta que no lleva a nada.
  const deportes = deportesDeProductos(productos.map(p => p.description))

  const nombres: Record<DestinoTipo, string> = {
    '':        '',
    categoria: [d.valor, subActual].filter(Boolean).join(' › '),
    marca:     `Marca › ${marcas.find(m => String(m.id) === d.valor)?.name ?? ''}`,
    deporte:   `Deporte › ${deportes.find(x => x.slug === d.valor)?.label ?? d.valor}`,
    busqueda:  `Búsqueda de “${d.valor}”`,
    libre:     value,
  }

  return (
    <div className={styles.destino}>
      <Select
        label="¿A dónde lleva?"
        value={d.tipo}
        options={TIPOS}
        // A "Link libre" se llega con el link que ya había, para ajustarlo a mano.
        onChange={t => cambiar({ tipo: t as DestinoTipo, valor: t === 'libre' ? value : '', sub: '' })}
      />

      {d.tipo === 'categoria' && (
        <Select label="Categoría" value={d.valor} onChange={elegirValor}
          options={conActual(categorias.map(c => ({ value: c.name, label: c.name })), d.valor, 'Elige una categoría')} />
      )}
      {d.tipo === 'categoria' && subs.length > 0 && (
        <Select label="Subcategoría (opcional)" value={subActual} onChange={sub => cambiar({ ...d, sub })}
          options={conActual(subs.map(s => ({ value: s.label, label: s.label })), subActual, 'Toda la categoría')} />
      )}
      {d.tipo === 'marca' && (
        <Select label="Marca" value={d.valor} onChange={elegirValor}
          options={conActual(marcas.map(m => ({ value: String(m.id), label: m.name })), d.valor, marcas.length ? 'Elige una marca' : 'No hay marcas visibles')} />
      )}
      {d.tipo === 'deporte' && (
        <Select label="Deporte" value={d.valor} onChange={elegirValor}
          options={conActual(deportes.map(x => ({ value: x.slug, label: x.label })), d.valor, deportes.length ? 'Elige un deporte' : 'Ningún producto tiene deporte')} />
      )}
      {d.tipo === 'busqueda' && (
        <Input label="Qué buscar" value={d.valor} onChange={e => elegirValor(e.target.value)} placeholder="casco" maxLength={80} />
      )}
      {d.tipo === 'libre' && (
        <Input label="Link" value={d.valor} onChange={e => elegirValor(e.target.value)} placeholder={`/catalogo-premium/${slug}/productos`} maxLength={500} />
      )}

      <p className={styles.destinoNota} aria-live="polite">
        {value ? `Lleva a: ${nombres[d.tipo]}` : 'Sin enlace: la tarjeta no se puede tocar.'}
      </p>
      {value && (
        <a className={styles.destinoProbar} href={value} target="_blank" rel="noopener noreferrer">
          Probar enlace
          <ExternalLink size={14} aria-hidden="true" />
        </a>
      )}
    </div>
  )
}
