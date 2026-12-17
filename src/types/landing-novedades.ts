// Tipos de las secciones nuevas de la landing (restaurantes y cafés, catálogo por plantillas, cobro venezolano).
// El contenido vive en src/lib/landing-novedades.ts; cada punto cita el archivo del código que lo respalda.

/** Nombre del ícono (se resuelve a un componente de lucide-react en la sección: aquí solo datos serializables). */
export type IconoNovedad =
  | 'cuentas' | 'tableta' | 'cocina' | 'antonio' | 'opinion' | 'ticket'
  | 'moneda' | 'mixto' | 'descuento' | 'credito'
  | 'enlace' | 'dominio' | 'qr'

/** Un punto mostrado en la landing. `prueba` = archivo del código de main que demuestra que existe (no se muestra al visitante). */
export interface PuntoNovedad {
  icono:  IconoNovedad
  titulo: string
  texto:  string
  prueba: string
}

/** Captura real de la app: versión de escritorio (1440) y de teléfono (390), ambas en WebP. */
export interface CapturaApp {
  escritorio: string
  telefono:   string
  alt:        string
  /** Medidas del WebP de escritorio si no es la captura completa de 1440×900 (p. ej. un recorte). */
  escritorioDims?: { width: number; height: number }
}

/** Plantilla del catálogo público. */
export interface PlantillaCatalogo {
  clave:   'premium' | 'generic' | 'carta'
  nombre:  string
  texto:   string
  captura: CapturaApp
  prueba:  string
}

/** Qué bloque de novedades ve una página /para-<segmento>. */
export type VarianteSegmento = 'comida' | 'tienda' | 'servicio'
