'use client'

import { useState } from 'react'
import { Check, ChevronDown, ConciergeBell, Minus } from 'lucide-react'
import { MOMENTO_ETIQUETA } from '@/lib/servicio/momentos'
import type { ItemChecklist } from './useServicio'
import a from './Asistente.module.css'

interface ChecklistServicioProps {
  items:    ItemChecklist[]
  onMarcar: (item: ItemChecklist) => void
}

/**
 * Rituales del negocio en la cuenta abierta (mesero y caja): cada uno con su estado. Contraído muestra cuántos van y si
 * alguno toca ahora; un toque en un ritual pendiente lo marca hecho (queda guardado con usuario y hora).
 */
export function ChecklistServicio({ items, onMarcar }: ChecklistServicioProps) {
  const [abierto, setAbierto] = useState(false)
  if (items.length === 0) return null
  const hechos = items.filter(i => i.estado === 'hecho').length
  const tocan = items.filter(i => i.estado === 'ahora').length

  return (
    <div className={a.checklist} data-testid="servicio-checklist">
      {/* ui-ok: encabezado plegable del checklist (fila completa tocable) */}
      <button type="button" className={a.checkCabeza} aria-expanded={abierto} onClick={() => setAbierto(v => !v)} data-testid="servicio-checklist-abrir">
        <ConciergeBell size={16} aria-hidden="true" />
        Servicio
        {tocan > 0 && <span className={a.checkToca}>{tocan === 1 ? '1 toca ahora' : `${tocan} tocan ahora`}</span>}
        <span className={a.checkCuenta}>{hechos} de {items.length}</span>
        <ChevronDown size={18} aria-hidden="true" className={a.chevron} />
      </button>
      {abierto && (
        <ul className={a.checkLista}>
          {items.map(i => {
            const hecho = i.estado === 'hecho'
            const meta = hecho || i.estado === 'omitido'
              ? `${i.estado === 'omitido' ? 'Ahora no · ' : ''}${i.quien ?? ''} ${i.hora ?? ''}`.trim()
              : i.estado === 'ahora' ? 'Toca ahora' : MOMENTO_ETIQUETA[i.ritual.momento]
            return (
              <li key={i.ritual.id}>
                {/* ui-ok: fila del checklist; tocarla marca el ritual hecho */}
                <button
                  type="button" className={a.checkItem} data-estado={i.estado} disabled={hecho}
                  aria-label={hecho ? `${i.ritual.texto}: hecho` : `Marcar hecho: ${i.ritual.texto}`}
                  onClick={() => onMarcar(i)} data-testid="servicio-ritual"
                >
                  <span className={a.marca} aria-hidden="true">
                    {hecho ? <Check size={14} /> : i.estado === 'omitido' ? <Minus size={14} /> : null}
                  </span>
                  <span className={a.checkTexto}>{i.ritual.texto}</span>
                  <span className={a.checkMeta}>{meta}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
