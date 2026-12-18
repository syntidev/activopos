import { NextRequest, NextResponse } from 'next/server'
import { verifyToken } from '@/lib/auth'
import { handleCustomDomains } from '@/lib/custom-domains-middleware'

// Prefijos públicos — todos con slash final para evitar bypass tipo /catalogo-admin
const PUBLIC_PREFIXES = [
  '/login',
  '/registro',
  '/api/auth/',
  '/catalogo/',
  '/api/catalog/',
  '/api/public/',
  '/api/og/',                             // tarjetas para compartir (WhatsApp/Facebook las piden sin sesión)
  '/api/web/',                            // manifest PWA del catálogo de cada negocio (lo pide el navegador sin sesión)
  '/api/marketing/',                      // contenido público de marketing (planes, segmentos)
  '/para-',                               // landings SEO por segmento (/para-carniceria, etc.) — públicas
  '/blog/',                               // posts individuales del blog público (/blog está en PUBLIC_EXACT)
  '/api/blog',                            // endpoint público del blog — server fetch propio no reenvía cookies

  '/api/r/',                              // descarga pública de reportes por token
  '/api/onboarding/',
  '/evento/',                             // sitio público del evento (200K): sin sesión
]

// Rutas exactas públicas — no usan startsWith
const PUBLIC_EXACT = new Set([
  '/',
  '/recursos',
  '/segmentos',
  '/blog',
  '/faq',
  '/soporte',
  '/contacto',
  '/nosotros',
  '/planes',
  '/legal',
  '/privacidad',
  '/terminos',
  '/landing.html',
  '/sitemap.xml',
  '/robots.txt',
  '/llms.txt',
  '/catalogo',                         // landing sin slug — fallback público, no requiere auth
  '/kit-200k',                         // landing pública de preventa Kit 200K (OnBike) — sin auth
  '/api/reports/monthly/pending',        // n8n: lista pending (x-api-key)
  '/api/reports/monthly/mark-pending',   // n8n: marca todos como pending (x-api-key)
  '/api/reports/monthly/mark-notified',  // n8n: marca notificado + guarda wa_url (x-api-key)
  '/api/integraciones/kredix/reintentar', // cron del puente Kredix: lo autoriza KREDIX_CRON_SECRET (Bearer), no la sesión
])

// Segmentos top-level de rutas protegidas conocidas — (dashboard), (admin) y /api/*.
// Cualquier ruta que NO matchee público NI esta lista es desconocida para el
// sistema: se deja pasar (NextResponse.next) para que Next.js resuelva el 404
// nativo en vez de redirigir a /login (evita el soft-404 loop que desperdicia
// crawl budget de Google). Si agregas una carpeta nueva bajo (dashboard) o
// (admin), agrégala aquí también.
const PROTECTED_PREFIXES = [
  '/analytics', '/ayuda', '/caja', '/catalogo-digital', '/clientes', '/configuracion',
  '/cotizaciones', '/devoluciones', '/escritorio', '/finanzas', '/inventario', '/kds',
  '/mesero', '/metricas', '/mi-turno', '/onboarding', '/pedidos', '/pos', '/productos', '/proveedores', '/reportes',
  '/reservas', '/restaurante', '/tu-dia', '/usuarios', '/ventas',
  '/admin', '/blog-admin', '/businesses', '/invoices', '/settings', '/stats', '/tickets',
  '/api/',
]

// URLs del route-group (admin): /businesses y /stats no viven bajo /admin,
// así que se listan explícitamente para que el middleware las cubra (defense-in-depth)
const SUPER_ADMIN_ONLY = [
  '/admin',
  '/api/admin',
  '/businesses',
  '/stats',
]

const ADMIN_ONLY = [
  '/onboarding',
  '/configuracion',
  '/finanzas',
  '/api/reports',
  '/api/metrics',
  '/reportes',
  '/metricas',
  '/pulso',
  '/analytics',
  '/api/analytics',
  '/api/quotations',
  '/cotizaciones',
  '/devoluciones',
  '/usuarios',
  '/api/returns',
  '/api/users',
  '/productos',
  '/proveedores',
  '/inventario',
  '/reservas',
  '/api/reservas',
  '/api/servicio/config',
]

// Rol restringido `operador_reservas`: a diferencia de cashier (que solo pierde
// ADMIN_ONLY), este rol DENIEGA POR DEFECTO. Solo entra a lo listado aquí: el
// módulo Reservas y lo mínimo que necesita para funcionar. Todo lo demás
// (POS, productos, reportes, config, usuarios…) se rechaza: las páginas
// redirigen a /reservas y las APIs responden 403.
interface OperadorRule {
  path: string
  /** true = solo esa ruta exacta; false = también sus subrutas */
  exact?: boolean
  /** Si se omite, cualquier método */
  methods?: readonly string[]
  /** En vez de `path`: la ruta debe calzar COMPLETA con esta expresión (subrutas con id, p. ej. /api/pos/drafts/123). */
  pattern?: RegExp
}

const OPERADOR_ALLOWED: readonly OperadorRule[] = [
  { path: '/reservas' },
  { path: '/api/reservas' },
  // Selector de colección de la página. Exacto y solo GET: sus subrutas
  // (/api/collections/[slug]/products) devuelven productos del negocio.
  { path: '/api/collections', exact: true, methods: ['GET'] },
  // Foto de entrega. La propia ruta limita al operador al tipo "reservas".
  { path: '/api/upload/image', exact: true, methods: ['POST'] },
]

// Módulo Restaurante (Business.restaurante_enabled): mismos roles restringidos,
// deniegan por defecto. Sin pantallas propias aún (MeseroShell en R2, KDSShell en R3);
// la lista solo fija hasta dónde podrán llegar. Cada API revisa además el flag y el rol.
const WAITER_ALLOWED: readonly OperadorRule[] = [
  { path: '/restaurante' },
  { path: '/api/restaurante' },
]
const KITCHEN_ALLOWED: readonly OperadorRule[] = [
  { path: '/kds' },
  { path: '/api/restaurante/kds' },
  { path: '/api/kds/orders', methods: ['GET'] },   // KDS legado (negocios sin el módulo): la cocina lo lee
]

// Modo mesero en tableta (settings.pos_modo_mesero): rol restringido, deniega por defecto. Toma pedidos y marcha sobre las
// cuentas del Modo Caja; NUNCA cobra ni ve caja, ventas, reportes, costos ni configuración (todo eso cae en el 403 de abajo).
// Cada API revisa además el interruptor y el rol (borrar cuenta, precio manual, anular e imprimir cuenta: 403 en la propia ruta).
const MESERO_ALLOWED: readonly OperadorRule[] = [
  { path: '/mesero' },
  // Las cuentas abiertas (borradores): listar, abrir con etiqueta y guardar líneas. Borrar (anular) es de la caja.
  { path: '/api/pos/drafts', exact: true, methods: ['GET', 'POST'] },
  { path: '', pattern: /^\/api\/pos\/drafts\/\d+$/, methods: ['PATCH'] },
  // Marchar y estado de la comanda; "Pedir la cuenta".
  { path: '', pattern: /^\/api\/pos\/cuentas\/\d+\/comanda$/, methods: ['GET', 'POST'] },
  { path: '', pattern: /^\/api\/pos\/cuentas\/\d+\/pedir-cuenta$/, methods: ['POST'] },
  // Armar la cuenta (separar / mover platos a otra cuenta): el MISMO endpoint del Modo Caja. Sin cobro: el endpoint solo
  // reparte líneas, y responde 403 al mesero si el dueño apagó «El mesero puede dividir y mover cuentas».
  { path: '', pattern: /^\/api\/pos\/cuentas\/\d+\/separar$/, methods: ['POST'] },
  // Productos para tomar el pedido (sin costo: lib/redact.ts) y Favoritos.
  { path: '/api/products', exact: true, methods: ['GET'] },
  { path: '/api/products/search', exact: true, methods: ['GET'] },
  { path: '', pattern: /^\/api\/products\/\d+\/variants$/, methods: ['GET'] },
  { path: '/api/pos/favoritos', exact: true, methods: ['GET'] },
  // Servicio inteligente (el asistente): contexto del motor, checklist de la cuenta y apagarlo para sí mismo. NO la configuración.
  { path: '/api/servicio/contexto', exact: true, methods: ['GET'] },
  { path: '/api/servicio/checks', exact: true, methods: ['GET', 'POST'] },
  { path: '/api/servicio/preferencia', exact: true, methods: ['POST'] },
  // Venta sugerida: medir la tarjeta con producto (mostrada / agregada / ignorada). El panel (Reportes) NO.
  { path: '/api/servicio/sugerencias', exact: true, methods: ['POST'] },
  // Estímulo al equipo: "Mi turno" (solo sus propios números; la API no acepta pedir a otra persona). El panel del dueño NO.
  { path: '/mi-turno', exact: true },
  { path: '/api/servicio/mi-turno', exact: true, methods: ['GET'] },
  // Opinión del cliente: "Pásale la tableta" tras el cobro de una cuenta (solo el token de una venta ya cobrada).
  { path: '/api/opinion/token', exact: true, methods: ['GET'] },
]

const RESTRICTED_ROLES: Record<string, { rules: readonly OperadorRule[]; home: string }> = {
  operador_reservas: { rules: OPERADOR_ALLOWED, home: '/reservas' },
  mesero:            { rules: MESERO_ALLOWED,   home: '/mesero' },
  waiter:            { rules: WAITER_ALLOWED,   home: '/restaurante/mesas' },
  kitchen:           { rules: KITCHEN_ALLOWED,  home: '/kds' },
}

function restrictedAllows(rules: readonly OperadorRule[], pathname: string, method: string): boolean {
  return rules.some(rule => {
    const pathOk = rule.pattern ? rule.pattern.test(pathname) : rule.exact
      ? pathname === rule.path
      : pathname === rule.path || pathname.startsWith(rule.path + '/')
    return pathOk && (!rule.methods || rule.methods.includes(method))
  })
}


export async function middleware(req: NextRequest) {
  // Dominios propios de tenants (onbikemargarita.com, cafeconbike.com…): rewrite/redirect según CUSTOM_DOMAINS, antes de cualquier otra regla.
  const custom = handleCustomDomains(req)
  if (custom) return custom

  const { pathname } = req.nextUrl

  // Rutas exactas (raíz, landing estático)
  if (PUBLIC_EXACT.has(pathname)) {
    return NextResponse.next()
  }

  // Activos estáticos y datos públicos genéricos (no de tenant)
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api/rates') ||
    pathname.startsWith('/api/size-guide') ||
    pathname.startsWith('/icons/') ||
    pathname.startsWith('/uploads/')
  ) {
    return NextResponse.next()
  }

  // Prefijos públicos (login, catálogo, auth API)
  if (PUBLIC_PREFIXES.some(p => pathname.startsWith(p))) {
    return NextResponse.next()
  }

  // Ruta desconocida (no pública, no protegida conocida) — deja que Next.js
  // resuelva el 404 nativo. NUNCA redirect a /login para rutas inexistentes.
  if (!PROTECTED_PREFIXES.some(p => pathname.startsWith(p))) {
    return NextResponse.next()
  }

  const token = req.cookies.get('activopos_session')?.value

  if (!token) {
    return NextResponse.redirect(new URL('/login', req.url))
  }

  const session = await verifyToken(token)

  if (!session) {
    const res = NextResponse.redirect(new URL('/login', req.url))
    res.cookies.delete('activopos_session')
    return res
  }

  // Rol restringido: primero, antes de cualquier otra regla. Lo que no esté en
  // la lista blanca no existe para él.
  const restricted = RESTRICTED_ROLES[session.role]
  if (restricted && !restrictedAllows(restricted.rules, pathname, req.method)) {
    return pathname.startsWith('/api/')
      ? NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
      : NextResponse.redirect(new URL(restricted.home, req.url))
  }

  if (SUPER_ADMIN_ONLY.some(p => pathname.startsWith(p))) {
    if (session.role !== 'super_admin') {
      return pathname.startsWith('/api/')
        ? NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
        : NextResponse.redirect(new URL('/escritorio', req.url))
    }
  }

  if (ADMIN_ONLY.some(p => pathname.startsWith(p))) {
    if (session.role === 'cashier') {
      return NextResponse.redirect(new URL('/pos', req.url))
    }
  }

  // Onboarding redirect — admin only, from dashboard root
  if (
    session.role === 'admin' &&
    session.onboardingCompleted === false &&
    pathname === '/escritorio' &&
    !pathname.startsWith('/onboarding')
  ) {
    return NextResponse.redirect(new URL('/onboarding', req.url))
  }

  const res = NextResponse.next()
  res.headers.set('x-user-id', String(session.userId))
  res.headers.set('x-business-id', String(session.businessId))
  res.headers.set('x-user-role', session.role)
  return res
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|favicon-96x96.png|favicon.svg|apple-touch-icon.png|site.webmanifest|activopos-logo-icon.svg|activopos-logo-flat-positive.svg|activopos-logo-flat-positive.png|activopos-logo-adaptive.svg|web-app-manifest-192x192.png|web-app-manifest-512x512.png|og-image.png).*)'],
}
