'use client'

import { useRef } from 'react'
import { ChevronDown, LayoutGrid, X } from 'lucide-react'
import styles from './catalogo.module.css'

export interface SubcategoriaItem { key: string; label: string; total: number }
/** `key: null` = "Todos". `subs` solo viene en la categoría activa; `desplegable` = tiene subcategorías. */
export interface CategoriaItem { key: string | null; label: string; total: number; desplegable?: boolean; subs?: SubcategoriaItem[] }

interface Props {
  items:       CategoriaItem[]
  activa:      string | null
  sub:         string | null
  onCategoria: (key: string | null) => void
  onSub:       (categoria: string, sub: string) => void
}

/** Categorías de la Tienda con subcategorías en acordeón: la misma lista en el lateral y en la hoja del teléfono. */
export function CategoriasLista({ items, activa, sub, onCategoria, onSub }: Props) {
  const fila = (activo: boolean): string => `${styles.catalogSidebarItem} ${activo ? styles.catalogSidebarItemActive : ''}`
  return (
    <ul className={styles.categoriaLista}>
      {items.map(item => {
        const elegida = activa === item.key && !sub
        const subs = item.subs ?? []
        return (
          <li key={item.key ?? 'todos'}>
            <button type="button" className={fila(elegida)} aria-current={elegida ? 'true' : undefined}
              aria-expanded={item.desplegable ? activa === item.key : undefined} onClick={() => onCategoria(item.key)}>
              <span className={styles.categoriaNombre}>
                {item.label}
                {item.desplegable && <ChevronDown size={14} aria-hidden="true" />}
              </span>
              <span className={styles.catalogSidebarCount}>{item.total}</span>
            </button>
            {subs.length > 0 && item.key !== null && (
              <ul className={`${styles.categoriaLista} ${styles.categoriaSubs}`} aria-label={`Subcategorías de ${item.label}`}>
                {subs.map(s => (
                  <li key={s.key}>
                    <button type="button" className={fila(sub === s.key)} aria-current={sub === s.key ? 'true' : undefined}
                      onClick={() => onSub(item.key as string, s.key)}>
                      <span className={styles.categoriaNombre}>{s.label}</span>
                      <span className={styles.catalogSidebarCount}>{s.total}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Teléfono y tableta: botón "Categorías" que abre la lista en una hoja (<dialog> nativo: foco y Escape gratis). */
export function CategoriasHoja(props: Props) {
  const dialogo = useRef<HTMLDialogElement>(null)
  const cerrar = (): void => dialogo.current?.close()
  const actual = props.items.find(i => i.key !== null && i.key === props.activa)
  return (
    <>
      <button type="button" className={styles.categoriasBtn} onClick={() => dialogo.current?.showModal()} aria-haspopup="dialog">
        <LayoutGrid size={16} aria-hidden="true" />
        Categorías
        {actual && <span className={styles.categoriasActual}>{actual.subs?.find(s => s.key === props.sub)?.label ?? actual.label}</span>}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <dialog ref={dialogo} className={styles.categoriasHoja} aria-label="Categorías" onClick={e => { if (e.target === e.currentTarget) cerrar() }}>
        <div className={styles.filterPanelHeader}>
          <h2 className={styles.filterPanelTitle}>Categorías</h2>
          <button type="button" className={styles.filterPanelClose} onClick={cerrar} aria-label="Cerrar categorías">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className={styles.categoriasCuerpo}>
          <CategoriasLista
            {...props}
            onCategoria={key => {
              props.onCategoria(key)
              // Con subcategorías la hoja queda abierta para elegir una (un segundo toque la cierra).
              if (!props.items.find(i => i.key === key)?.desplegable || key === props.activa) cerrar()
            }}
            onSub={(categoria, s) => { props.onSub(categoria, s); cerrar() }}
          />
        </div>
      </dialog>
    </>
  )
}
