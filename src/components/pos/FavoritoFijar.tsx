'use client'

import { useCallback, useRef, useState } from 'react'
import type { MouseEvent, PointerEvent } from 'react'
import { Star, StarOff } from 'lucide-react'
import { Button, Modal, useToast } from '@/components/ui'
import { fijarFavorito } from '@/hooks/usePosFavoritos'

/**
 * Fijar / quitar un producto de la pestaña Favoritos DESDE el POS (solo admin y super_admin; el servidor da 403 al cajero).
 * Gesto: mantener presionado la tarjeta (táctil) o clic derecho (escritorio) → menú con una sola acción.
 */

const PRESION_MS = 550
const TOLERANCIA_PX = 10

interface Objetivo { id: number; name: string; fijado: boolean }

export interface PresionLargaHandlers {
  onPointerDown:   (e: PointerEvent<HTMLElement>) => void
  onPointerMove:   (e: PointerEvent<HTMLElement>) => void
  onPointerUp:     () => void
  onPointerLeave:  () => void
  onPointerCancel: () => void
  onContextMenu:   (e: MouseEvent<HTMLElement>) => void
  onClickCapture:  (e: MouseEvent<HTMLElement>) => void
}

export interface FijarFavoritoApi {
  /** Handlers para el contenedor de la tarjeta; undefined si el usuario no puede fijar (cajero). */
  gesto: (p: { id: number; name: string; is_favorite: boolean }) => PresionLargaHandlers | undefined
  /** ⭐ actual del producto, con lo que se cambió en esta sesión del POS. */
  esFijado: (p: { id: number; is_favorite: boolean }) => boolean
  menu: JSX.Element
}

export function useFijarFavorito(puedeFijar: boolean): FijarFavoritoApi {
  const { toast } = useToast()
  const [objetivo, setObjetivo] = useState<Objetivo | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [local, setLocal] = useState<ReadonlyMap<number, boolean>>(new Map())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inicio = useRef<{ x: number; y: number } | null>(null)
  const disparada = useRef(false)

  const esFijado = useCallback((p: { id: number; is_favorite: boolean }): boolean => local.get(p.id) ?? p.is_favorite, [local])

  const cancelar = (): void => { if (timer.current) clearTimeout(timer.current); timer.current = null; inicio.current = null }

  const gesto = (p: { id: number; name: string; is_favorite: boolean }): PresionLargaHandlers | undefined => {
    if (!puedeFijar) return undefined
    const abrir = (): void => { disparada.current = true; setObjetivo({ id: p.id, name: p.name, fijado: esFijado(p) }) }
    return {
      onPointerDown: e => {
        disparada.current = false
        cancelar()
        if (e.pointerType === 'mouse' && e.button !== 0) return
        inicio.current = { x: e.clientX, y: e.clientY }
        timer.current = setTimeout(abrir, PRESION_MS)
      },
      onPointerMove: e => {
        if (!inicio.current) return
        if (Math.abs(e.clientX - inicio.current.x) > TOLERANCIA_PX || Math.abs(e.clientY - inicio.current.y) > TOLERANCIA_PX) cancelar()
      },
      onPointerUp:     cancelar,
      onPointerLeave:  cancelar,
      onPointerCancel: cancelar,
      onContextMenu: e => {
        e.preventDefault()
        cancelar()
        if (!disparada.current) abrir()
      },
      // La presión larga NO agrega el producto al ticket.
      onClickCapture: e => {
        if (!disparada.current) return
        e.preventDefault()
        e.stopPropagation()
        disparada.current = false
      },
    }
  }

  const confirmar = async (): Promise<void> => {
    if (!objetivo) return
    setGuardando(true)
    const valor = !objetivo.fijado
    const ok = await fijarFavorito(objetivo.id, valor)
    setGuardando(false)
    if (!ok) { toast('No se pudo cambiar el favorito.', 'error'); return }
    setLocal(prev => new Map(prev).set(objetivo.id, valor))
    toast(valor ? `${objetivo.name} fijado en Favoritos.` : `${objetivo.name} quitado de Favoritos.`, 'success')
    setObjetivo(null)
  }

  const menu = (
    <Modal open={!!objetivo} onClose={() => setObjetivo(null)} title={objetivo?.name ?? ''} size="sm">
      <Button
        variant={objetivo?.fijado ? 'secondary' : 'primary'}
        fullWidth
        loading={guardando}
        onClick={() => { void confirmar() }}
        leftIcon={objetivo?.fijado ? <StarOff size={18} aria-hidden="true" /> : <Star size={18} aria-hidden="true" />}
        data-testid="fijar-favorito"
      >
        {objetivo?.fijado ? 'Quitar de Favoritos' : 'Fijar en Favoritos'}
      </Button>
    </Modal>
  )

  return { gesto, esFijado, menu }
}
