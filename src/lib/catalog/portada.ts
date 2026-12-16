/**
 * ¿La portada es PROPIA del negocio? Solo si es una imagen subida a sus carpetas (/uploads/<id>/… o /storage/tenants/<id>/…),
 * con su mismo id. Cualquier otra ruta (imágenes públicas de ActivoPOS, enlaces externos, fotos de bancos de los demos) no es
 * su portada: el catálogo 360 muestra entonces la cabecera simple del negocio. Sirve igual en el servidor y en la ruta pública.
 */
const PROPIA_RE = /^\/(?:uploads|storage\/tenants)\/(\d{1,9})\/[^\\\0]+$/

export function esPortadaPropia(ruta: string | null | undefined, businessId: number): boolean {
  if (!ruta || ruta.includes('..')) return false
  const m = PROPIA_RE.exec(ruta)
  return m !== null && Number(m[1]) === businessId
}
