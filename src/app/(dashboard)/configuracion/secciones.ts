import {
  Building2, RefreshCw, Store, CreditCard, Wallet, ShieldCheck, Printer, LayoutTemplate, Type, UtensilsCrossed, Palette,
  Layers, Tag, Truck, Globe, BarChart3, Ticket, CalendarDays, Users, Crown, Puzzle, Bell, ConciergeBell, MessageSquareHeart, Link2, type LucideIcon,
} from 'lucide-react'
import type { HelpModule } from '@/lib/help-content'

/**
 * Fuente ÚNICA del menú de Configuración: grupos (por uso, con su color), secciones, ids viejos que redirigen y el índice
 * del buscador de ajustes. El menú lateral, la URL (?tab=), el buscador y los tests leen de aquí.
 *
 * Colores: los MISMOS que la barra lateral principal usa para el grupo equivalente (tokens --cfg-* en tokens.css):
 *  Mi negocio y Plan y sistema = SISTEMA (gris), Vender y cobrar = VENTAS (marca), Tickets e impresión = CAJA (verde),
 *  Catálogo y carta = CATÁLOGO (naranja), Salón y cocina = Plano del salón (VENTAS), Equipo y accesos = morado de
 *  INTELIGENCIA (la barra principal no tiene grupo de equipo; se elige el único color libre para que no se confunda
 *  con los grupos vecinos).
 */

export type GrupoId = 'negocio' | 'vender' | 'tickets' | 'catalogo' | 'salon' | 'equipo' | 'integraciones' | 'plan'

export type SeccionId =
  | 'negocio' | 'tasa'
  | 'punto-venta' | 'cobros' | 'precios' | 'permisos' | 'servicio' | 'opinion'
  | 'impresion'
  | 'plantilla' | 'vitrina' | 'carta' | 'tema' | 'landing' | 'colecciones' | 'marcas' | 'envios' | 'identidad' | 'seo' | 'kit200k' | 'evento'
  | 'restaurante'
  | 'equipo'
  | 'kredix'
  | 'plan' | 'modulos' | 'notificaciones'

/** Qué tiene este negocio: decide qué secciones existen (lo resuelve page.tsx en el servidor). */
export interface FlagsConfig {
  isCarta: boolean
  landingSectionsEnabled: boolean
  identidadEnabled: boolean
  kitEnabled: boolean
  eventoEnabled: boolean
  restauranteEnabled: boolean
  /** Puente Kredix (Business.kredix_enabled): la sección solo existe con el flag y para el admin. */
  kredixEnabled: boolean
}

/** Un ajuste buscable: texto que ve el dueño, palabras extra y el `data-ajuste` del cuadro que se resalta al saltar. */
export interface Ajuste { texto: string; claves?: string; ancla?: string }

export interface Seccion {
  id: SeccionId
  grupo: GrupoId
  label: string
  descripcion: string
  Icon: LucideIcon
  /** Texto de ayuda (src/lib/help-content.ts) del botón "?" de la sección. */
  ayuda: HelpModule
  visible?: (f: FlagsConfig) => boolean
  ajustes: readonly Ajuste[]
}

export interface Grupo { id: GrupoId; label: string }

export const GRUPOS: readonly Grupo[] = [
  { id: 'negocio',  label: 'Mi negocio' },
  { id: 'vender',   label: 'Vender y cobrar' },
  { id: 'tickets',  label: 'Tickets e impresión' },
  { id: 'catalogo', label: 'Catálogo y carta' },
  { id: 'salon',    label: 'Salón y cocina' },
  { id: 'equipo',   label: 'Equipo y accesos' },
  { id: 'integraciones', label: 'Integraciones' },
  { id: 'plan',     label: 'Plan y sistema' },
]

const noCarta = (f: FlagsConfig): boolean => !f.isCarta

export const SECCIONES: readonly Seccion[] = [
  {
    id: 'negocio', grupo: 'negocio', label: 'Datos del negocio', Icon: Building2, ayuda: 'config-negocio',
    descripcion: 'Nombre, RIF, dirección, teléfono (WhatsApp) y logo. Un solo logo y un solo teléfono para todo el sistema.',
    ajustes: [
      { texto: 'Logo del negocio', claves: 'imagen marca carta', ancla: 'logo' },
      { texto: 'Nombre del negocio', claves: 'razón social rif', ancla: 'datos' },
      { texto: 'Teléfono / WhatsApp del negocio', claves: 'whatsapp celular contacto correo', ancla: 'contacto' },
      { texto: 'Dirección, ciudad y estado', ancla: 'datos' },
    ],
  },
  {
    id: 'tasa', grupo: 'negocio', label: 'Tasa del dólar', Icon: RefreshCw, ayuda: 'config-tasa',
    descripcion: 'Con qué tasa se calculan los bolívares: BCV automática o manual por el día.',
    ajustes: [{ texto: 'Tasa del dólar (BCV o manual)', claves: 'tasa bcv cambio bolívares dolar', ancla: 'tasa' }],
  },
  {
    id: 'punto-venta', grupo: 'vender', label: 'Punto de venta', Icon: Store, ayuda: 'config-punto-venta',
    descripcion: 'Cómo trabaja la caja: Modo Caja, Modo mesero, Favoritos y tickets abiertos.',
    ajustes: [
      { texto: 'Modo Caja restaurante (cuentas en lista)', claves: 'cuentas mesas', ancla: 'modo-caja' },
      { texto: 'Modo mesero en tableta', claves: 'mesero tableta mesonero', ancla: 'modo-mesero' },
      { texto: 'Favoritos del POS y su orden', claves: 'estrella fijados primera pestaña', ancla: 'favoritos' },
      { texto: 'Máximo de tickets abiertos', claves: 'pestañas multi ticket', ancla: 'tickets-abiertos' },
    ],
  },
  {
    id: 'cobros', grupo: 'vender', label: 'Medios de cobro', Icon: CreditCard, ayuda: 'config-cobros',
    descripcion: 'Formas de pago, dispositivos y los datos que le das al cliente para pagarte.',
    ajustes: [
      { texto: 'Medios de pago (activar y ordenar)', claves: 'efectivo zelle pago móvil punto', ancla: 'medios' },
      { texto: 'Datos de cobro (Pago Móvil, Zelle, transferencia)', claves: 'banco titular cédula pago movil', ancla: 'datos-cobro' },
      { texto: 'Cashea y financiamiento', claves: 'financiadora cuotas' },
    ],
  },
  {
    id: 'precios', grupo: 'vender', label: 'Precios y divisa', Icon: Wallet, ayuda: 'config-precios',
    descripcion: 'En qué moneda cobras, precio Divisa, Cashea, métodos divisa y el descuento por pagar en divisa.',
    ajustes: [
      { texto: 'Cobras en (Bs, $ o ambos)', claves: 'moneda cobro', ancla: 'cp-moneda' },
      { texto: 'Precio Divisa', claves: 'divisa dolares', ancla: 'cp-divisa' },
      { texto: 'Cashea', claves: 'financiamiento', ancla: 'cp-cashea' },
      { texto: 'Métodos divisa (solo métodos en $)', claves: 'zelle usdt efectivo dolares', ancla: 'cp-metodos' },
      { texto: 'Pedidos web sin pago (vencen solos)', claves: 'reserva vencer horas', ancla: 'cp-vence' },
      { texto: 'Descuento por pago en divisa', claves: 'porcentaje', ancla: 'cp-descuento' },
    ],
  },
  {
    id: 'permisos', grupo: 'vender', label: 'Permisos de caja', Icon: ShieldCheck, ayuda: 'config-permisos',
    descripcion: 'Qué puede hacer un cajero sin pedir el PIN de un administrador.',
    ajustes: [
      { texto: 'Cajeros cambian precios sin PIN', claves: 'precio modificar', ancla: 'precios-sin-pin' },
      { texto: 'Descuento máximo de un cajero', claves: 'porcentaje descuento', ancla: 'descuento-maximo' },
    ],
  },
  {
    id: 'servicio', grupo: 'vender', label: 'Servicio (asistente)', Icon: ConciergeBell, ayuda: 'servicio',
    descripcion: 'El asistente del mesero, la caja, la tienda y los pedidos web: rituales y plantillas, chequeo de mesa, postre o bebida, «Combina con…», el estímulo al equipo y tus avisos del día. Le cambias el nombre y el tono.',
    ajustes: [
      { texto: 'Activar el asistente', claves: 'tips asistente servicio avisos antonio' },
      { texto: 'Nombre y tono del asistente', claves: 'antonio sofia usted formal tutear nombre propio version personalidad', ancla: 'asistente' },
      { texto: 'Rituales de servicio', claves: 'tomar servilletas salsas limpiar mesa checklist plantilla verificado' },
      { texto: 'Plantillas de rituales: comida, tienda y pedidos web', claves: 'retail accesorio garantia cuidados volver catalogo pedido confirmar listo opinion' },
      { texto: 'Minutos del chequeo de mesa', claves: 'como esta todo tiempo' },
      { texto: 'Combina con… (venta sugerida)', claves: 'pares combos acompañante papas sugerir vender mas upselling', ancla: 'combina' },
      { texto: 'Mínimo de tickets y confianza de los pares', claves: 'soporte confianza venta sugerida', ancla: 'combina' },
      { texto: 'Reconocimientos al equipo (Mi turno)', claves: 'estimulo mesero premio incentivo mejor servicio mesa perfecta postres vendidos verificado', ancla: 'equipo' },
      { texto: 'Resumen semanal del equipo en Notificaciones', claves: 'aviso semana desempeño', ancla: 'equipo' },
      { texto: 'Opiniones mínimas para «Mejor servicio»', claves: 'opinion promedio reconocimiento', ancla: 'equipo' },
      { texto: 'Avisos del día para el dueño (Escritorio y Tu Día)', claves: 'antonio alertas stock bajo opiniones bajas cuentas viejas', ancla: 'dueno' },
      { texto: 'Consejos de ActivoPOS', claves: 'tips sistema sugerencias de uso', ancla: 'dueno' },
    ],
  },
  {
    id: 'opinion', grupo: 'vender', label: 'Opinión del cliente', Icon: MessageSquareHeart, ayuda: 'opinion',
    descripcion: 'Opinión privada por QR o en la tableta, enlace para reseñar en Google y alertas de opiniones bajas.',
    ajustes: [
      { texto: 'Activar opinión del cliente', claves: 'encuesta calificacion' },
      { texto: 'Enlace para reseñar en Google', claves: 'google reseña review place id' },
      { texto: 'QR de opinión en el ticket', claves: 'qr ticket' },
    ],
  },
  {
    id: 'impresion', grupo: 'tickets', label: 'Tickets e impresión', Icon: Printer, ayuda: 'config-impresion',
    descripcion: 'Tipo de documento de venta, qué se imprime en el ticket, la impresora y las condiciones de cotización.',
    ajustes: [
      { texto: 'Tipo de documento de venta (ticket o factura de servicio)', claves: 'factura ticket térmico 58mm', ancla: 'tipo-documento' },
      { texto: 'Contenido del ticket', claves: 'prefijo pie bolívares divisas', ancla: 'ticket' },
      { texto: 'Impresora', claves: 'imprimir térmica', ancla: 'impresora' },
      { texto: 'Condiciones de cotización', claves: 'cotización presupuesto', ancla: 'cotizacion' },
    ],
  },
  {
    id: 'plantilla', grupo: 'catalogo', label: 'Plantilla del catálogo', Icon: LayoutTemplate, ayuda: 'config-plantilla',
    descripcion: 'El diseño que ven tus clientes: Clásica, Premium o Carta.',
    ajustes: [{ texto: 'Plantilla del catálogo', claves: 'clásica premium carta diseño', ancla: 'plantilla' }],
  },
  {
    id: 'vitrina', grupo: 'catalogo', label: 'Textos y horario', Icon: Type, ayuda: 'config-vitrina',
    descripcion: 'Título, descripción, moneda visible, Instagram y horario del catálogo público.',
    ajustes: [
      { texto: 'Título y descripción del catálogo', ancla: 'vitrina' },
      { texto: 'Moneda visible en el catálogo', claves: 'dólares bolívares', ancla: 'vitrina' },
      { texto: 'Instagram', ancla: 'vitrina' },
      { texto: 'Horario de atención', claves: 'abierto cerrado', ancla: 'horario' },
    ],
  },
  {
    id: 'carta', grupo: 'catalogo', label: 'Carta', Icon: UtensilsCrossed, ayuda: 'config-carta', visible: f => f.isCarta,
    descripcion: 'Pedidos, diseño, horario y portadas de tu carta.',
    ajustes: [
      { texto: 'Pausar pedidos de la carta', claves: 'pausa' },
      { texto: 'Diseño de la carta', claves: 'estilo acento color' },
      { texto: 'Horario de la carta', claves: 'abierto cerrado', ancla: 'horario' },
      { texto: 'Portadas de la carta', claves: 'imagen banner', ancla: 'portadas' },
    ],
  },
  {
    id: 'tema', grupo: 'catalogo', label: 'Tema visual', Icon: Palette, ayuda: 'configuracion', visible: noCarta,
    descripcion: 'Colores, textos y banners del catálogo.', ajustes: [{ texto: 'Tema visual del catálogo', claves: 'colores banner' }],
  },
  {
    id: 'landing', grupo: 'catalogo', label: 'Landing', Icon: LayoutTemplate, ayuda: 'configuracion', visible: f => noCarta(f) && f.landingSectionsEnabled,
    descripcion: 'Secciones de la portada del catálogo.', ajustes: [{ texto: 'Secciones de la portada', claves: 'landing portada' }],
  },
  {
    id: 'colecciones', grupo: 'catalogo', label: 'Colecciones', Icon: Layers, ayuda: 'configuracion', visible: f => noCarta(f) && f.landingSectionsEnabled,
    descripcion: 'Agrupaciones de productos.', ajustes: [{ texto: 'Colecciones', claves: 'agrupaciones' }],
  },
  {
    id: 'marcas', grupo: 'catalogo', label: 'Marcas', Icon: Tag, ayuda: 'configuracion', visible: f => noCarta(f) && f.landingSectionsEnabled,
    descripcion: 'Marcas que muestra el catálogo.', ajustes: [{ texto: 'Marcas', claves: 'marca' }],
  },
  {
    id: 'envios', grupo: 'catalogo', label: 'Envíos', Icon: Truck, ayuda: 'configuracion', visible: noCarta,
    descripcion: 'Envíos por encomienda de los pedidos del catálogo.', ajustes: [{ texto: 'Envíos por encomienda', claves: 'envio delivery mrw zoom' }],
  },
  {
    id: 'identidad', grupo: 'catalogo', label: 'Identidad web', Icon: Globe, ayuda: 'configuracion', visible: f => f.identidadEnabled,
    descripcion: 'Ícono de la pestaña e imagen para compartir.', ajustes: [{ texto: 'Identidad web (favicon e imagen para compartir)', claves: 'favicon icono' }],
  },
  {
    id: 'seo', grupo: 'catalogo', label: 'SEO y Analítica', Icon: BarChart3, ayuda: 'configuracion', visible: f => f.identidadEnabled,
    descripcion: 'Google y métricas del catálogo.', ajustes: [{ texto: 'SEO y Analítica', claves: 'google analytics pixel meta' }],
  },
  {
    id: 'kit200k', grupo: 'catalogo', label: 'Kit 200K', Icon: Ticket, ayuda: 'config-kit200k', visible: f => f.kitEnabled,
    descripcion: 'Kit de la carrera 200K.', ajustes: [{ texto: 'Kit 200K', claves: 'kit carrera' }],
  },
  {
    id: 'evento', grupo: 'catalogo', label: 'Evento', Icon: CalendarDays, ayuda: 'configuracion', visible: f => f.eventoEnabled,
    descripcion: 'Sitio del evento.', ajustes: [{ texto: 'Evento', claves: 'patrocinantes' }],
  },
  {
    id: 'restaurante', grupo: 'salon', label: 'Salón y cocina', Icon: UtensilsCrossed, ayuda: 'restaurante', visible: f => f.restauranteEnabled,
    descripcion: 'Áreas, mesas, modificadores y puntos de preparación.',
    ajustes: [
      { texto: 'Áreas y mesas del salón', claves: 'plano mesa' },
      { texto: 'Modificadores', claves: 'extras ingredientes' },
      { texto: 'Puntos de preparación (cocina, barra)', claves: 'estación kds cocina' },
    ],
  },
  {
    id: 'equipo', grupo: 'equipo', label: 'Equipo y accesos', Icon: Users, ayuda: 'config-equipo',
    descripcion: 'Usuarios de todos los roles, PIN de tableta, tabletas del local, PIN de seguridad y tu contraseña.',
    ajustes: [
      { texto: 'Usuarios (cajero, mesero, mesonero, cocina…)', claves: 'usuario mesero mesonero cocinero cajero administrador rol crear', ancla: 'usuarios' },
      { texto: 'PIN de tableta por usuario', claves: 'pin tableta', ancla: 'usuarios' },
      { texto: 'Tabletas del local', claves: 'tableta pin registrar', ancla: 'tabletas' },
      { texto: 'PIN de seguridad del negocio', claves: 'pin anulaciones cierre', ancla: 'pin' },
      { texto: 'Mi contraseña', claves: 'clave password cambiar', ancla: 'contrasena' },
    ],
  },
  {
    id: 'kredix', grupo: 'integraciones', label: 'Kredix', Icon: Link2, ayuda: 'kredix', visible: f => f.kredixEnabled,
    descripcion: 'Crédito Kredix en el cobro, productos con serial y la bandeja de envíos a Kredix.',
    ajustes: [
      { texto: 'Conexión con Kredix (probar)', claves: 'kredix credito conectar', ancla: 'kredix-conexion' },
      { texto: 'Cajeros pueden vender a Crédito Kredix', claves: 'kredix cajero permiso credito', ancla: 'kredix-permisos' },
      { texto: 'Métodos de pago de la inicial en Kredix', claves: 'kredix inicial efectivo zelle pago movil', ancla: 'kredix-metodos' },
      { texto: '% de mora sugerido para planes', claves: 'kredix plan cuotas mora financiar financiada', ancla: 'kredix-plan' },
      { texto: 'Bandeja de envíos a Kredix', claves: 'kredix error rechazado reintentar pendiente', ancla: 'kredix-envios' },
    ],
  },
  {
    id: 'plan', grupo: 'plan', label: 'Tu plan', Icon: Crown, ayuda: 'configuracion',
    descripcion: 'Tu plan y lo que incluye.', ajustes: [{ texto: 'Tu plan', claves: 'suscripción pago' }],
  },
  {
    id: 'modulos', grupo: 'plan', label: 'Módulos', Icon: Puzzle, ayuda: 'configuracion',
    descripcion: 'Qué partes del sistema usas.', ajustes: [{ texto: 'Módulos', claves: 'restaurante inventario activar' }],
  },
  {
    id: 'notificaciones', grupo: 'plan', label: 'Notificaciones', Icon: Bell, ayuda: 'configuracion',
    descripcion: 'Avisos del sistema.', ajustes: [{ texto: 'Notificaciones', claves: 'avisos alertas' }],
  },
]

/** Ids del menú anterior que ya no existen → sección nueva (los enlaces y marcadores viejos siguen sirviendo). */
export const IDS_VIEJOS: Readonly<Record<string, SeccionId>> = {
  general: 'punto-venta',
  empresa: 'negocio',
  cobroprecios: 'precios',
  usuarios: 'equipo',
  tabletas: 'equipo',
}

export const SECCION_INICIAL: SeccionId = 'negocio'

export function seccionesVisibles(f: FlagsConfig): Seccion[] {
  return SECCIONES.filter(s => !s.visible || s.visible(f))
}

/** ?tab= → sección visible. Ids viejos se traducen; uno desconocido o no disponible para el negocio → null. */
export function resolverSeccion(tab: string | null | undefined, f: FlagsConfig): SeccionId | null {
  if (!tab) return null
  const id = (IDS_VIEJOS[tab] ?? tab) as SeccionId
  return seccionesVisibles(f).some(s => s.id === id) ? id : null
}

const normalizar = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export interface Resultado { seccion: Seccion; ajuste: Ajuste }

/** Buscador de ajustes: varias palabras = todas deben estar (en el ajuste, sus claves o el nombre de la sección). */
export function buscarAjustes(q: string, f: FlagsConfig, max = 8): Resultado[] {
  const palabras = normalizar(q).trim().split(/\s+/).filter(Boolean).slice(0, 5)
  if (palabras.length === 0) return []
  const out: Resultado[] = []
  for (const seccion of seccionesVisibles(f)) {
    for (const ajuste of seccion.ajustes) {
      const texto = normalizar(`${ajuste.texto} ${ajuste.claves ?? ''} ${seccion.label}`)
      if (palabras.every(p => texto.includes(p))) out.push({ seccion, ajuste })
    }
  }
  return out.slice(0, max)
}
