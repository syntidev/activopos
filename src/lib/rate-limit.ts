import { RateLimiterMemory } from 'rate-limiter-flexible'

// RateLimiterMemory no es cluster-safe — pendiente Redis en producción
export const loginLimiter = new RateLimiterMemory({
  points:   5,    // 5 intentos por IP
  duration: 900,  // en 15 minutos (900 s)
})

// Segunda capa: por email — sobrevive rotación de IPs / spoofing de XFF
export const loginEmailLimiter = new RateLimiterMemory({
  points:   10,   // 10 intentos por email
  duration: 900,  // en 15 minutos (900 s)
})

export const catalogLimiter = new RateLimiterMemory({
  points:   60,   // 60 requests
  duration: 60,   // por minuto
})

// Fotos de la ficha del catálogo 360 (GET /api/catalog/[slug]/foto/[id]): una ficha pide 1-3 anchos por foto y la URL es
// inmutable (caché del navegador y de Nginx), así que 240/min por IP solo frena a quien intente regenerar en masa. Por proceso.
export const catalogFotoLimiter = new RateLimiterMemory({
  points:   240,
  duration: 60,
})

// Búsqueda pública del catálogo (GET /api/catalog/[slug]/search): además del tope por IP, un tope por SLUG para que
// muchas IPs juntas no puedan raspar un mismo catálogo. Por proceso (RateLimiterMemory), como los demás.
export const catalogSearchSlugLimiter = new RateLimiterMemory({
  points:   300,  // 300 búsquedas por catálogo
  duration: 60,   // por minuto
})

// Checkout público (POST /api/catalog/[slug]/order). Todos son RateLimiterMemory: por PROCESO, no
// compartidos entre instancias PM2 (en cluster de N procesos el tope efectivo es hasta N veces mayor).
// La defensa que SÍ es consistente entre procesos es la de DB: máx. 3 pedidos 'received' por cédula/teléfono.
export const catalogOrderIpLimiter = new RateLimiterMemory({
  points:   10,   // 10 pedidos por IP
  duration: 900,  // en 15 minutos
})

export const catalogOrderPhoneLimiter = new RateLimiterMemory({
  points:   6,    // 6 pedidos por teléfono (llave slug:teléfono)
  duration: 3600, // en 1 hora
})

export const catalogOrderCedulaLimiter = new RateLimiterMemory({
  points:   6,    // 6 pedidos por cédula (llave slug:cédula)
  duration: 3600, // en 1 hora
})

// Consulta "¿hay dirección guardada?" (POST /api/catalog/[slug]/saved-address): anti-enumeración de cédulas.
export const savedAddressIpLimiter = new RateLimiterMemory({
  points:   10,   // 10 consultas por IP
  duration: 900,  // en 15 minutos
})

export const savedAddressCedulaLimiter = new RateLimiterMemory({
  points:   5,    // 5 consultas por slug+cédula
  duration: 3600, // en 1 hora
})

// Misma consulta, llave slug+teléfono: quien rota cédulas con un teléfono conocido también se frena.
export const savedAddressPhoneLimiter = new RateLimiterMemory({
  points:   5,    // 5 consultas por slug+teléfono
  duration: 3600, // en 1 hora
})

export const onboardingLimiter = new RateLimiterMemory({
  points:   3,    // 3 registros por IP
  duration: 3600, // en 1 hora
})

// Separado de onboardingLimiter — probar slugs no debe agotar el límite de registro
export const slugCheckLimiter = new RateLimiterMemory({
  points:   20,   // 20 verificaciones por IP
  duration: 3600, // en 1 hora
})

export const aiChatLimiter = new RateLimiterMemory({
  points:   20,   // 20 mensajes por minuto por usuario
  duration: 60,
})

export const ratesLimiter = new RateLimiterMemory({
  points:   30,   // 30 requests por IP
  duration: 60,   // por minuto
})

// Suite E2E: cada página del panel pide la tasa, y una corrida completa pasa de 30/min desde 127.0.0.1 → 429 en cascada.
// Exención SOLO en entorno de pruebas: NODE_ENV=test, o E2E=1 con un servidor que NO sea de producción (`next dev`).
// `next start`/PM2 corren con NODE_ENV=production, así que en el VPS esto es siempre false aunque alguien exporte E2E=1.
export const ratesLimiterExentoE2E: boolean =
  process.env.NODE_ENV === 'test' || (process.env.E2E === '1' && process.env.NODE_ENV !== 'production')

export const uploadLimiter = new RateLimiterMemory({
  points:   20,   // 20 uploads por IP
  duration: 60,   // por minuto
})

// Landing pública de reservas (ej. /kit-200k) — sin sesión, mismo criterio que catalogLimiter
export const reservaPublicLimiter = new RateLimiterMemory({
  points:   10,   // 10 reservas por IP
  duration: 3600, // en 1 hora
})

// Solicitudes de patrocinio (POST /api/public/evento/[slug]/patrocinio): solo cuentan las bien formadas.
export const patrocinioSolicitudLimiter = new RateLimiterMemory({
  points:   5,    // 5 solicitudes por IP
  duration: 3600, // en 1 hora
})

// Firma de mensajes de QZ Tray (/api/qz/sign): con sesión, se limita por USUARIO,
// no por IP -- varios cajeros comparten la IP del local. QZ firma una llamada por
// operación (conectar, listar, imprimir), así que 120/min sobra para un POS real
// y frena a quien use el endpoint como oráculo de firmas.
export const qzSignLimiter = new RateLimiterMemory({
  points:   120,  // 120 firmas por usuario
  duration: 60,   // por minuto
})

// Lectura de etiquetas con visión (/api/label-capture/ocr): con sesión, se limita por USUARIO.
// Cada llamada cuesta una inferencia en NVIDIA; 30/min sobra para fotografiar a mano.
export const labelOcrLimiter = new RateLimiterMemory({
  points:   30,   // 30 lecturas por usuario
  duration: 60,   // por minuto
})

// Alta rápida (/api/quick-add/lookup): cada consulta puede salir a bases públicas externas.
export const quickAddLookupLimiter = new RateLimiterMemory({
  points:   60,   // 60 consultas por usuario
  duration: 60,   // por minuto
})

// Alta rápida: altas y correcciones (/api/quick-add/products*) y carga inicial (/api/quick-add/context).
export const quickAddWriteLimiter = new RateLimiterMemory({
  points:   120,  // 120 escrituras por usuario
  duration: 60,   // por minuto
})
export const quickAddContextLimiter = new RateLimiterMemory({
  points:   30,   // 30 cargas por usuario
  duration: 60,   // por minuto
})

// cf-connecting-ip (Cloudflare lo fija) y, sin él, x-real-ip (Nginx lo fija con $remote_addr). NUNCA la
// primera entrada de x-forwarded-for: es la que escribe el propio cliente y rotarla evade todos los límites.
export const getClientIp = (req: Request): string =>
  req.headers.get('cf-connecting-ip')?.trim()
  || req.headers.get('x-real-ip')?.trim()
  || '127.0.0.1'

// Eventos de Pulso (POST /api/public/events): llave `ip:slug`. Un visitante normal manda ~1 lote cada 3 s;
// 60/min deja margen y frena a quien intente inflar la analítica. Por proceso (RateLimiterMemory), como los demás.
export const pulsoEventsLimiter = new RateLimiterMemory({
  points:   60,   // 60 lotes por ip:slug
  duration: 60,   // por minuto
})

// Activar/desactivar el módulo Restaurante (POST /api/restaurante/activacion): llave = business_id de la sesión.
// Es una acción rara y con efectos en el menú de todo el negocio; 10 por minuto sobra. Por proceso, como los demás.
export const restauranteToggleLimiter = new RateLimiterMemory({
  points:   10,   // 10 cambios por negocio
  duration: 60,   // por minuto
})

// Opinión del cliente (POST /api/public/opinion/[token]): página pública sin sesión. Llave = IP. 20 envíos por IP en 10 min
// sobran para un local (cada token sirve una sola vez) y frenan a quien pruebe tokens a ciegas. Por proceso, como los demás.
export const opinionIpLimiter = new RateLimiterMemory({
  points:   20,   // 20 envíos por IP
  duration: 600,  // en 10 minutos
})

// Token de "Pásale la tableta" (GET /api/opinion/token): cajero y mesero. Llave = negocio:usuario. 30 por hora sobran para
// un turno normal (un token por cuenta cobrada) y frenan a quien recorra cuentas buscando tokens. El admin no pasa por aquí.
export const opinionTokenUserLimiter = new RateLimiterMemory({
  points:   30,   // 30 pedidos de token por usuario
  duration: 3600, // por hora
})
