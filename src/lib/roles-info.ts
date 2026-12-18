/* ============================================================
   ActivoPOS — Roles y puertas de entrada (FUENTE ÚNICA)
   Alimenta: la ayuda «Roles y accesos» (help-content.ts › accesos), la línea
   «Entra en · Puede · No puede» al elegir rol en Usuarios, el aviso de modos
   del POS y el encabezado del Modo mesero. Nunca se copia este texto a mano.

   Las rutas de entrada salen del CÓDIGO, no de un documento:
     - Roles restringidos: `home` de RESTRICTED_ROLES en src/middleware.ts.
     - admin / cashier con correo: login/page.tsx → /escritorio (super_admin → /businesses).
     - Entrada con PIN en la tableta del local: HOME_BY_ROLE en src/lib/tableta.ts.
   tests/ayuda-modos-roles.spec.ts falla si alguno de esos sitios cambia y este archivo no.
   Módulo puro (sin servidor): lo importan componentes de cliente.
   ============================================================ */

import type { UserRole } from '@/types'

export interface RolInfo {
  rol:      UserRole
  /** Nombre del rol tal como se ve en Usuarios. */
  nombre:   string
  /** Pantalla a la que llega al iniciar sesión con correo y clave. */
  entra:    string
  /** Pantalla a la que llega al entrar con PIN en una tableta del local (solo roles con PIN). */
  entraPin?: string
  /** Detalle de la entrada, en lenguaje llano. */
  entraDetalle: string
  puede:    string
  noPuede:  string
  /** Qué tiene que estar encendido para que el rol exista o funcione. */
  requiere?: string
}

/** Login único: todos los roles entran por la misma puerta. Los dominios propios mandan el panel a activopos.com. */
export const LOGIN_UNICO = 'activopos.com/login'

export const ROLES_INFO: Record<UserRole, RolInfo> = {
  super_admin: {
    rol: 'super_admin', nombre: 'Super Admin', entra: '/businesses',
    entraDetalle: 'Panel del sistema con todos los negocios.',
    puede: 'administrar todos los negocios: plan, módulos de pago, plantilla del catálogo y soporte',
    noPuede: 'no es un rol del negocio: no se crea desde Usuarios',
  },
  admin: {
    rol: 'admin', nombre: 'Administrador', entra: '/escritorio',
    entraDetalle: 'Escritorio. La primera vez, la guía de inicio (/onboarding).',
    puede: 'todo el negocio: vender y cobrar, productos, inventario, reportes, finanzas, configuración y usuarios; ve los avisos del día del asistente en Escritorio y Tu Día y elige su nombre y tono',
    noPuede: 'ver otros negocios ni encender módulos de pago, el plan o la plantilla del catálogo (lo hace ActivoPOS)',
  },
  cashier: {
    rol: 'cashier', nombre: 'Cajero', entra: '/escritorio', entraPin: '/pos',
    entraDetalle: 'Escritorio con su correo; con PIN en la tableta del local entra directo al POS (/pos).',
    puede: 'vender y cobrar en el POS (con las tarjetas del asistente si el dueño lo enciende; a Crédito Kredix solo si el dueño lo permite en Integraciones › Kredix), abrir y cerrar caja, clientes, pedidos, «Mi turno» y, con el Modo mesero, la pantalla /mesero',
    noPuede: 'productos, inventario, proveedores, reportes, finanzas, cotizaciones, devoluciones, configuración ni usuarios; no ve costos ni utilidad ni los avisos del dueño',
  },
  mesero: {
    rol: 'mesero', nombre: 'Mesero (tableta)', entra: '/mesero', entraPin: '/mesero',
    entraDetalle: 'Solo la pantalla Modo mesero, con su correo y clave o con su PIN en la tableta del local.',
    puede: 'abrir cuentas con mesa o nombre, agregar productos, nota por plato, marchar a cocina, pedir la cuenta (entera o en partes iguales), separar la cuenta, mover platos a otra cuenta y renombrarla (si el dueño lo permite) y ver «Mi turno» (solo sus números: lo verificado y, aparte, lo que marcó)',
    noPuede: 'cobrar, dar descuentos, cambiar precios, anular cuentas ni lo ya marchado, imprimir la cuenta, ver costos, caja, reportes ni configuración',
    requiere: 'Modo Caja y Modo mesero encendidos (Configuración › Vender y cobrar › Punto de venta)',
  },
  waiter: {
    rol: 'waiter', nombre: 'Mesonero', entra: '/restaurante/mesas', entraPin: '/restaurante/mesas',
    entraDetalle: 'El Salón del módulo Restaurante (también con PIN en la tableta del local).',
    puede: 'abrir mesas, tomar y enviar pedidos a cocina, marcar servido y pedir la cuenta',
    noPuede: 'cobrar ni salir del módulo Restaurante',
    requiere: 'módulo Restaurante activo',
  },
  kitchen: {
    rol: 'kitchen', nombre: 'Cocinero', entra: '/kds', entraPin: '/kds',
    entraDetalle: 'La pantalla de cocina (también con PIN en la tableta del local).',
    puede: 'ver los pedidos de su punto de preparación y marcarlos en preparación y listos',
    noPuede: 'tomar pedidos, cobrar ni ver nada fuera de la pantalla de cocina',
    requiere: 'módulo Restaurante activo',
  },
  operador_reservas: {
    rol: 'operador_reservas', nombre: 'Operador de reservas', entra: '/reservas',
    entraDetalle: 'Solo el módulo Reservas.',
    puede: 'trabajar las reservas y subir la foto de entrega',
    noPuede: 'POS, productos, reportes, configuración ni nada más del negocio',
    requiere: 'módulo Reservas activo',
  },
}

/** Orden en que se explican los roles (de más acceso a menos). */
export const ROLES_ORDEN: readonly UserRole[] = ['super_admin', 'admin', 'cashier', 'mesero', 'waiter', 'kitchen', 'operador_reservas']

/** La línea corta que se ve al elegir un rol en Usuarios. */
export function lineaRol(rol: UserRole): { entra: string; puede: string; noPuede: string } {
  const r = ROLES_INFO[rol]
  return { entra: r.entraPin && r.entraPin !== r.entra ? `${r.entra} (con PIN: ${r.entraPin})` : r.entra, puede: r.puede, noPuede: r.noPuede }
}

/* ── Modos del POS (interruptores de Configuración › Vender y cobrar › Punto de venta) ── */

export const MODO_CAJA_INFO = {
  nombre:  'Modo Caja',
  cambia:  'El POS deja las pestañas y trabaja por cuentas (mesa, nombre o «Para llevar») con su tiempo abierto, marcha a cocina y separa cuentas.',
} as const

export const MODO_MESERO_INFO = {
  nombre:  'Modo mesero',
  cambia:  'Las tabletas toman pedidos en /mesero sobre las mismas cuentas del Modo Caja y marchan a cocina; la caja cobra.',
  /** Encabezado de la pantalla /mesero. */
  encabezado: 'Modo mesero',
  lema:       'tomas pedidos, la caja cobra',
} as const

/** Texto del aviso del POS (solo admin) según qué modo falta encender. null = los dos están encendidos. */
export function avisoModos(modoCaja: boolean, modoMesero: boolean): string | null {
  if (!modoCaja) return 'Este negocio puede trabajar por cuentas (Modo Caja) y tomar pedidos en tableta (Modo mesero).'
  if (!modoMesero) return 'Este negocio puede tomar pedidos en tableta (Modo mesero) mientras la caja cobra.'
  return null
}
