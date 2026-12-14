import { expect as base } from '@playwright/test'

/**
 * expect de los specs del 200K: `next dev` compila cada ruta en su primera visita (hasta ~30 s en un equipo con poca
 * memoria) y el tope global de 8 s daba fallas falsas. Las aserciones que pasan no tardan más por esto.
 */
export const expect = base.configure({ timeout: 30_000 })
