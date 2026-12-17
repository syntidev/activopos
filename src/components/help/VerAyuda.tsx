'use client'

import { useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { HelpCircle } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { HelpModal } from './HelpModal'
import type { HelpModule } from '@/lib/help-content'

interface VerAyudaProps {
  module: HelpModule
  /** Texto del enlace. Por defecto «Ver ayuda». */
  texto?: string
  className?: string
}

/** Enlace corto «Ver ayuda» junto a un interruptor o un campo: abre la misma guía de /ayuda (HelpModal), sin salir de la página. */
export function VerAyuda({ module, texto = 'Ver ayuda', className }: VerAyudaProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        type="button" variant="ghost" size="sm" className={className}
        leftIcon={<HelpCircle size={14} aria-hidden="true" />}
        onClick={() => setOpen(true)}
        data-testid={`ver-ayuda-${module}`}
      >
        {texto}
      </Button>
      <AnimatePresence>
        {open && <HelpModal module={module} onClose={() => setOpen(false)} />}
      </AnimatePresence>
    </>
  )
}
