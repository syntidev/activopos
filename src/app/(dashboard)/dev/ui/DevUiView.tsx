'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import {
  BarraBusqueda, BarraGuardar, Campo, CampoConAccion, FilaSwitch, GrupoChips, Pestanas, ResumenContraible, Seccion,
} from '@/components/ui'
import styles from './devui.module.css'

const PESTANAS = ['General', 'Empresa', 'Impresión', 'Cobros', 'Envíos', 'Usuarios', 'Plan'].map(l => ({ id: l, label: l }))
const FILTROS = ['Todos', 'Catálogo: todos', 'Con stock', 'Sin stock', 'Cintas de manubrio', 'Cascos', 'Luces']

/** Cada pieza con datos de ejemplo. Aquí se ve cómo se comportan en 390 y en escritorio. */
export function DevUiView() {
  const [q, setQ] = useState('')
  const [tab, setTab] = useState('General')
  const [tallas, setTallas] = useState(['S', 'M', 'L', 'XL'])
  const [a, setA] = useState(true)
  const [b, setB] = useState(false)

  return (
    <div className={styles.demo}>
      <Seccion titulo="Campo" descripcion="Etiqueta, control, ayuda y error. 16 px, ancho completo.">
        <Campo label="Nombre del evento" defaultValue="Vuelta al Valle 200K" hint="Se muestra en la portada." />
        <Campo label="Con error" defaultValue="" error="Este campo es obligatorio." />
        <Campo as="select" label="Plantilla" defaultValue="b"><option value="a">Clásica</option><option value="b">Premium</option></Campo>
        <Campo as="textarea" label="Descripción" rows={3} defaultValue="Texto largo de ejemplo." />
      </Seccion>

      <Seccion titulo="CampoConAccion" descripcion="Con menos de 480 px el botón se apila a ancho completo.">
        <CampoConAccion label="Enlace" defaultValue="https://ejemplo.com/muy/largo" accion={{ texto: 'Copiar' }} />
      </Seccion>

      <Seccion titulo="GrupoChips" descripcion="Wrap ordenado, 44 px de alto, quitar y agregar.">
        <GrupoChips
          etiqueta="Tallas de ejemplo"
          chips={tallas}
          onQuitar={t => setTallas(prev => prev.filter(x => x !== t))}
          agregar={{ label: 'Agregar talla', placeholder: 'ej. 3XL', maxLength: 20, onAgregar: v => (tallas.includes(v.toUpperCase()) ? 'Ya existe.' : (setTallas(p => [...p, v.toUpperCase()]), null)) }}
        />
      </Seccion>

      <Seccion titulo="FilaSwitch" descripcion="Toda la fila es tocable.">
        <FilaSwitch etiqueta="Venta abierta" ayuda="El público ve la tienda." activo={a} onChange={setA} />
        <FilaSwitch etiqueta="Mostrar en el menú" activo={b} onChange={setB} />
      </Seccion>

      <Seccion titulo="Pestanas" descripcion="Scroll horizontal; con más de 5, en móvil pasan a <select>.">
        <Pestanas items={PESTANAS} valor={tab} onChange={setTab} ariaLabel="Secciones de ejemplo" />
      </Seccion>

      <Seccion titulo="BarraBusqueda y ResumenContraible" descripcion="Buscador arriba y fijo; KPI contraídos en móvil.">
        <ResumenContraible resumen="Inversión $7.863 · Venta est. $462.568" clave="dev-ui">
          <div className={styles.kpis}>
            <div className={styles.kpi}>Inversión<br /><strong>$7.863</strong></div>
            <div className={styles.kpi}>Venta estimada<br /><strong>$462.568</strong></div>
            <div className={styles.kpi}>Productos<br /><strong>312</strong></div>
          </div>
        </ResumenContraible>
        <BarraBusqueda
          valor={q}
          onChange={setQ}
          placeholder="Buscar por nombre o código"
          ariaLabel="Buscar productos"
          accion={{ texto: 'Nuevo producto', icono: <Plus size={18} aria-hidden="true" />, onClick: () => undefined }}
          filtros={FILTROS.map(f => <button key={f} type="button" className={styles.chipFiltro}>{f}</button>)}
        />
      </Seccion>

      <BarraGuardar onGuardar={() => undefined} estado="Cambios sin guardar" />
    </div>
  )
}
