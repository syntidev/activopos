'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BarraGuardar } from '@/components/ui/Seccion'
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard'

/**
 * Guardado coherente por sección de Configuración: UNA BarraGuardar abajo de la sección, sin importar cuántas piezas
 * (tasa, límite de tickets, datos del negocio…) tenga. Cada pieza con formulario se registra con useGuardadoSeccion:
 * dice si tiene cambios, si son válidos y cómo guardarlos. La barra aparece solo con cambios pendientes, guarda todas
 * las piezas con cambios y avisa al salir sin guardar (UnsavedChangesContext: menú lateral, recargar y cambiar de sección).
 * Los interruptores que guardan al instante no se registran: siguen igual, con su Toast.
 * Sin provider (la pieza usada fuera de Configuración) el hook devuelve false y la pieza muestra su propio botón.
 */

interface Estado { dirty: boolean; valido: boolean }
type Guardar = () => Promise<boolean>

interface Registro {
  poner: (id: string, estado: Estado) => void
  quitar: (id: string) => void
  guardadores: React.MutableRefObject<Map<string, Guardar>>
}

const Ctx = createContext<Registro | null>(null)

const MENSAJE = 'Tienes cambios sin guardar en esta sección. Si sales ahora, se pierden.'

export function GuardadoSeccion({ children }: { children: ReactNode }) {
  const [estados, setEstados] = useState<Record<string, Estado>>({})
  const guardadores = useRef(new Map<string, Guardar>())
  const [guardando, setGuardando] = useState(false)

  const poner = useCallback((id: string, e: Estado): void => {
    setEstados(prev => (prev[id]?.dirty === e.dirty && prev[id]?.valido === e.valido ? prev : { ...prev, [id]: e }))
  }, [])
  const quitar = useCallback((id: string): void => {
    guardadores.current.delete(id)
    setEstados(prev => { if (!(id in prev)) return prev; const n = { ...prev }; delete n[id]; return n })
  }, [])
  const registro = useMemo<Registro>(() => ({ poner, quitar, guardadores }), [poner, quitar])

  const sucias = Object.entries(estados).filter(([, e]) => e.dirty).map(([id]) => id)
  const invalida = Object.values(estados).some(e => e.dirty && !e.valido)
  useUnsavedChangesGuard(sucias.length > 0, MENSAJE)

  const guardarTodo = async (): Promise<void> => {
    setGuardando(true)
    try {
      for (const id of sucias) {
        const g = guardadores.current.get(id)
        if (g && !(await g())) break
      }
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Ctx.Provider value={registro}>
      {children}
      {sucias.length > 0 && (
        <div data-testid="config-barra-guardar">
          <BarraGuardar
            onGuardar={() => { void guardarTodo() }}
            guardando={guardando}
            disabled={invalida}
            etiqueta="Guardar cambios"
            estado={invalida ? 'Revisa los campos marcados' : 'Cambios sin guardar'}
          />
        </div>
      )}
    </Ctx.Provider>
  )
}

/**
 * Registra una pieza con formulario en la barra de su sección. `guardar` debe devolver true si guardó (la pieza muestra
 * su Toast). Devuelve true si hay barra de sección (la pieza oculta su botón propio).
 */
export function useGuardadoSeccion(id: string, dirty: boolean, guardar: Guardar, valido = true): boolean {
  const reg = useContext(Ctx)
  if (reg) reg.guardadores.current.set(id, guardar)
  useEffect(() => { reg?.poner(id, { dirty, valido }) }, [reg, id, dirty, valido])
  useEffect(() => () => { reg?.quitar(id) }, [reg, id])
  return reg !== null
}
