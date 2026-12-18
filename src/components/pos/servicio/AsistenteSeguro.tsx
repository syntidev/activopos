'use client'

import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'

/**
 * Límite de errores del asistente (servicio inteligente). Si la tarjeta o el motor lanzan al pintar, el asistente
 * desaparece y la pantalla (Cobrar, Marchar, Enviar a cocina) sigue viva: el asistente nunca bloquea el servicio.
 * No muestra nada al equipo; deja el error en la consola para soporte.
 */
export class AsistenteSeguro extends Component<{ children: ReactNode }, { fallo: boolean }> {
  state = { fallo: false }

  static getDerivedStateFromError(): { fallo: boolean } {
    return { fallo: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('[asistente] se apagó por un error; el servicio sigue', error, info.componentStack)
  }

  render(): ReactNode {
    return this.state.fallo ? null : this.props.children
  }
}
