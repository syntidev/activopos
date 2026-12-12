export type ServicioPunto = 'agua' | 'isotonico' | 'fruta' | 'gel' | 'mecanica' | 'medico' | 'bano'

/** Marca asignada a un punto (panel): el patrocinio con su empresa y logo ya cargados. */
export interface MarcaPuntoDTO {
  patrocinio_id: number
  empresa:       string
  logo_path:     string | null
  principal:     boolean
  orden:         number
  /** Se está mostrando hoy en la web (pago al día o publicado por el organizador). */
  visible:       boolean
}

/** Punto de hidratación como lo ve el panel (todos, también los ocultos). */
export interface PuntoDTO {
  id:         number
  numero:     number
  nombre:     string
  km:         number
  lugar:      string
  referencia: string | null
  servicios:  ServicioPunto[]
  lat:        number | null
  lng:        number | null
  visible:    boolean
  orden:      number
  marcas:     MarcaPuntoDTO[]
}

export interface MarcaPunto {
  empresa: string
  logo:    string | null
  /** Clic contado: /r/[id]?u=punto_hidratacion. null si la marca no dejó enlace. */
  url:     string | null
}

/** Punto en la API pública: solo visibles y solo con las marcas que se pueden mostrar hoy. Informativo: sin cupos ni venta. */
export interface PuntoPublico {
  numero:     number
  nombre:     string
  km:         number
  lugar:      string
  referencia: string | null
  servicios:  ServicioPunto[]
  lat:        number | null
  lng:        number | null
  /** "Presentado por": la marca principal, si se puede mostrar hoy. */
  principal:  MarcaPunto | null
  /** Todas las marcas visibles hoy (la principal va primera), luego por orden. */
  marcas:     MarcaPunto[]
}
