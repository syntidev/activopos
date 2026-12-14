import { notFound } from 'next/navigation'

/**
 * Destino de la reescritura del middleware para una ruta que no existe en un dominio propio (custom-domains-middleware.ts).
 * Antes caía en el catch-all del marketing y salía la 404 de ActivoPOS con su menú; aquí solo se responde 404 y el not-found raíz
 * decide: la de la tienda en el dominio de una tienda premium, la de ActivoPOS en cualquier otro caso.
 */
export default function DominioNoEncontrado(): never {
  notFound()
}
