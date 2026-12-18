/* ============================================================
   ActivoPOS — Contenido de ayuda contextual por módulo
   Venezolano. Específico. Sin paja.
   Actualizado: Sprint 112 — Inventario completo de 17 módulos
   Nota: cotizaciones, pedidos, analytics y tu-dia son módulos nuevos sin
   card en ayuda/page.tsx todavía (HELP_CARDS + TITLE_TO_MODULE no los
   referencian) — contenido listo, falta la card para que sean alcanzables
   desde la grilla. El chat de texto libre (BOT_RULES) sí los cubre ya.
   ============================================================ */

import { MODULE_DISPLAY, PLAN_LIMITS } from './plan-limits'
import { KDS_COLA_MAX, KDS_FAQ_PREGUNTA, kdsFaqRespuesta } from './kds-oferta'
import { LOGIN_UNICO, MODO_CAJA_INFO, MODO_MESERO_INFO, ROLES_INFO, ROLES_ORDEN } from './roles-info'
import { DEFINICION_ASISTENTE, VERSIONES_ASISTENTE } from './servicio/asistente'

export interface HelpStep {
  title: string
  body:  string
}

export interface HelpFaq {
  q: string
  a: string
}

export interface HelpContent {
  title: string
  steps: HelpStep[]
  faqs:  HelpFaq[]
  tip?:  string
}

export const helpContent = {

  /* ── POS ──────────────────────────────────────────────── */
  // Dos formas de trabajar el POS: clásico (pestañas de tickets) y Modo Caja (cuentas en lista). El interruptor vive en
  // Configuración › Vender y cobrar › Punto de venta (settings.pos_modo_cuentas).
  pos: {
    title: 'Punto de Venta',
    steps: [
      {
        title: 'Dos modos: POS clásico o Modo Caja',
        body:  `POS clásico: ventas en pestañas (tickets), ideal para tiendas.\nModo Caja: ${MODO_CAJA_INFO.cambia}\nSe elige en Configuración › Vender y cobrar › Punto de venta (solo el administrador).`,
      },
      {
        title: 'Abre la caja',
        body:  'Antes de cobrar abre la caja declarando el efectivo inicial. La tasa BCV se congela en ese momento.',
      },
      {
        title: 'Busca el producto',
        body:  'Escribe el nombre o el código, o escanea con la cámara o una pistola USB. La primera pestaña, «Favoritos», trae a un toque lo que más se vende (se fijan con la estrella).',
      },
      {
        title: 'Ajusta la cantidad',
        body:  'Indica la cantidad (o los kilos si se vende por peso). El sistema calcula el total en USD y en Bs.',
      },
      {
        title: 'POS clásico: varios tickets en paralelo',
        body:  'Hasta 5 ventas abiertas por defecto (configurable en Configuración › General, entre 1 y 50). Pausa una, atiende a otro cliente y retómala. Toca la pestaña para renombrarla, por ejemplo «Mesa 3».',
      },
      {
        title: 'Modo Caja: abre una cuenta',
        body:  '1. Toca «+ Nueva» (o la tecla N) y escribe la mesa o el nombre.\n2. Agrega los productos.\n3. Cada cuenta muestra su tiempo abierto; en rojo, si pasó más de 1 hora sin cobrar.\nCon F1, F2 y F3 vas a Caja, Pedidos y Cocina.',
      },
      {
        title: 'Modo Caja: marcha a cocina',
        body:  '«Marchar» manda a cocina lo nuevo de la cuenta (la comanda). Desde el menú de la cuenta: «Cuenta para el cliente», «Reimprimir última comanda», «Mover / renombrar», «Dividir cuenta» y «Anular cuenta».',
      },
      {
        title: 'Modo Caja: separa o divide la cuenta',
        body:  '«Dividir cuenta» pasa platos a otra cuenta o la cobra en partes iguales. Las cuentas que el mesero pidió cobrar salen marcadas «Pide la cuenta».',
      },
      {
        title: 'Cobra',
        body:  'Elige el método: Pago Móvil, Zelle, Efectivo Bs, Efectivo USD, USDT, Binance. Puedes combinar varios en la misma venta (pago mixto). Si el negocio ofrece descuento por pago en divisa, al elegir un método en $ aparece «Aplicar»; en pago mixto el descuento toca solo la parte en divisa.',
      },
      {
        title: 'Ticket y comprobante',
        body:  'Al cobrar, el ticket sale por la impresora térmica de este equipo (si está configurada en Configuración › Tickets e impresión) o se abre en el navegador. También puedes mandar el comprobante por WhatsApp o como imagen.',
      },
    ],
    faqs: [
      {
        q: '¿Cómo activo el Modo Caja?',
        a: 'Configuración › Vender y cobrar › Punto de venta › «Modo Caja restaurante: cuentas en lista». Solo el administrador. Al apagarlo el POS vuelve a las pestañas.',
      },
      {
        q: '¿Puedo cobrar en Bs y dólares a la vez?',
        a: 'Sí. El sistema muestra ambos precios con la tasa BCV del día. Puedes recibir pago mixto (varios métodos en la misma venta).',
      },
      {
        q: '¿Cómo aplico un descuento?',
        a: 'Con «Descuento (PIN)»: lo autoriza el PIN de un administrador. El descuento por pago en divisa es aparte: se aplica en el cobro con «Aplicar», solo con métodos en $.',
      },
      {
        q: '¿Puedo cambiar el precio de un producto al vender?',
        a: 'Sí, con override de precio protegido por PIN de administrador, sin tocar el precio base del catálogo.',
      },
      {
        q: '¿Por qué imprime en el navegador y no en la térmica?',
        a: 'Porque este equipo no tiene la impresión térmica encendida. Ve a Configuración › Tickets e impresión › «Impresora de este equipo»: instala QZ Tray, elige la impresora y enciéndela. Se guarda por equipo.',
      },
      {
        q: '¿Qué pasa si me equivoco en la venta?',
        a: 'Un administrador la revierte desde Devoluciones. En Modo Caja, una cuenta sin cobrar se anula desde su menú; si ya se marchó a cocina, puedes registrar la merma.',
      },
      {
        q: '¿Por qué no aparece el producto en el POS?',
        a: 'Verifica que el producto esté activo y con la opción "Disponible en POS" marcada.',
      },
      {
        q: '¿Cómo vendo a crédito?',
        a: 'Toca «Vender a crédito», elige el cliente registrado y el plazo. El saldo y la fecha de vencimiento quedan en su ficha.',
      },
    ],
    tip: 'Si el negocio atiende mesas, el Modo Caja junto con el Modo mesero deja que las tabletas tomen pedidos mientras la caja cobra.',
  },

  /* ── INVENTARIO ───────────────────────────────────────── */
  inventario: {
    title: 'Inventario',
    steps: [
      {
        title: 'Ve el stock disponible',
        body:  'Stock actual por producto con su mínimo configurado. El badge rojo indica que estás bajo el mínimo.',
      },
      {
        title: 'Registra entradas con proveedor y costo',
        body:  'Cuando recibes mercancía, registra la entrada con el proveedor y el costo real — así el sistema calcula tu utilidad con precisión.',
      },
      {
        title: 'Registra consumo interno con nota',
        body:  'Para mermas, roturas o uso propio del negocio, registra el consumo con una nota obligatoria — queda trazado quién y por qué se descontó stock sin venta.',
      },
      {
        title: 'Usa el escáner de cámara en el buscador',
        body:  'Encuentra el producto más rápido escaneando el código de barras con la cámara del celular directamente en el buscador de Inventario.',
      },
      {
        title: 'Revisa el historial completo',
        body:  'Cada entrada y salida queda registrada con fecha, usuario y motivo. Filtra por producto, tipo de movimiento o rango de fechas y exporta a Excel.',
      },
      {
        title: 'Consulta los 4 KPIs de inventario',
        body:  'Inversión total en stock, venta estimada al precio de catálogo, utilidad potencial si vendes todo, y cantidad de productos con stock crítico.',
      },
    ],
    faqs: [
      {
        q: '¿Por qué el stock no bajó después de una venta?',
        a: 'El stock descuenta solo cuando la venta está en estado Pagado, no cuando se crea el ticket.',
      },
      {
        q: '¿Cómo corrijo un stock mal ingresado?',
        a: 'Usa Entrada Manual con cantidad negativa para restar unidades incorrectas.',
      },
      {
        q: '¿El stock de variantes es independiente?',
        a: 'Sí. Cada variante (talla, color) tiene su propio stock que descuenta por separado.',
      },
      {
        q: '¿Qué diferencia hay entre consumo interno y una venta anulada?',
        a: 'El consumo interno es stock que sale sin venta (merma, uso propio) y exige una nota. La venta anulada revierte una venta real ya cobrada.',
      },
      {
        q: '¿Puedo exportar el historial de movimientos?',
        a: 'Sí, a Excel, con los mismos filtros que tengas aplicados en pantalla.',
      },
    ],
    tip: 'Cada movimiento queda guardado — revisa el historial completo desde cada producto o exporta todo a Excel.',
  },

  /* ── PRODUCTOS ────────────────────────────────────────── */
  productos: {
    title: 'Productos',
    steps: [
      {
        title: 'Crea el producto',
        body:  'Nombre, precio en USD y categoría son obligatorios. El costo es importante para calcular tu utilidad real.',
      },
      {
        title: 'Elige el tipo de producto',
        body:  'Unidad (cantidad entera), Peso (kg, para carnicería o víveres), Servicio (sin stock) o Combo (agrupa varios productos en uno).',
      },
      {
        title: 'Sube hasta 3 fotos',
        body:  'La primera foto es la principal. Se comprimen automáticamente a WebP para que el catálogo cargue rápido. Usa imágenes claras con fondo neutro.',
      },
      {
        title: 'Agrega variantes si aplica',
        body:  'Activa el toggle Variantes, elige el preset (talla, color, sabor + tamaño o combinado) y el generador crea automáticamente todas las combinaciones con su stock individual.',
      },
      {
        title: 'Configura el precio Divisa',
        body:  'Si tienes clientes de tipo Divisa, el sistema aplica automáticamente el precio correspondiente según el tipo de cliente en el POS.',
      },
      {
        title: 'Configura visibilidad en catálogo',
        body:  'Marca "Visible en catálogo" para que aparezca en tu tienda online. Puedes tener productos solo en el POS sin mostrarlos al público, o controlar la visibilidad variante por variante.',
      },
      {
        title: 'Marca como Destacado',
        body:  'Los productos destacados aparecen primero en la sección Destacados del catálogo. Úsalo para tus mejores productos o promociones.',
      },
      {
        title: 'Importa o exporta por Excel',
        body:  'Usa el botón Migración para importar productos masivamente con la plantilla descargable, o exportar tu catálogo completo a Excel.',
      },
    ],
    faqs: [
      {
        q: '¿Cuántas fotos puedo subir por producto?',
        a: 'Hasta 3 imágenes por producto, comprimidas automáticamente a WebP. Se muestran como galería en el catálogo con miniaturas navegables.',
      },
      {
        q: '¿Cómo agrego tallas y colores?',
        a: 'Activa el toggle Variantes, elige el preset y el generador automático crea todas las combinaciones (ej. talla + color). Asigna stock a cada una.',
      },
      {
        q: '¿Puedo importar productos desde Excel?',
        a: 'Sí. Usa el botón Migración en la esquina superior derecha de Productos y descarga la plantilla si es tu primera vez.',
      },
      {
        q: '¿Cómo funciona la venta por peso?',
        a: 'Marca el tipo Peso al crear el producto. En el POS, el cajero ingresa los kilos (con decimales) en vez de unidades enteras.',
      },
      {
        q: '¿Qué es el precio Divisa?',
        a: 'Un precio distinto que se aplica automáticamente en el POS cuando vendes a un cliente marcado como Divisa en su ficha.',
      },
      {
        q: '¿Qué es "Visible en catálogo"?',
        a: 'Controla si el producto aparece en tu tienda pública. Puedes tenerlo activo en el POS pero oculto al público, y también ocultar variantes específicas.',
      },
      {
        q: '¿Por qué no veo el producto en el catálogo?',
        a: 'Verifica que tenga: precio mayor a 0, opción "Visible en catálogo" marcada, y que el catálogo esté activo en Configuración.',
      },
    ],
    tip: 'Agrégale el código de barras para venderlo más rápido con el escáner.',
  },

  /* ── CATÁLOGO DIGITAL ─────────────────────────────────── */
  catalogo: {
    title: 'Catálogo Digital',
    steps: [
      {
        title: 'Activa el catálogo en Configuración',
        body:  'Ve a Configuración → Catálogo Digital. Activa el módulo, elige un slug (tu-negocio) y guarda. Tu URL queda lista: activopos.com/catalogo/tu-negocio',
      },
      {
        title: 'Descarga tu código QR',
        body:  'Configuración → Catálogo Digital genera un QR descargable de tu URL — imprímelo para el local o compártelo digital.',
      },
      {
        title: 'Personaliza tu tienda',
        body:  'Sube tu logo, hasta 3 banners de portada, descripción del negocio y elige entre 10 temas visuales por segmento (retail, comida, moda, etc.).',
      },
      {
        title: 'Crea y organiza las categorías',
        body:  'Ve a Productos → Categorías. Crea las categorías con nombre y color. Sube una imagen representativa a cada una — aparece como ícono circular en la vitrina.',
      },
      {
        title: 'Da de alta los productos para el catálogo',
        body:  'En cada producto activa "Visible en catálogo". Agrega precio, descripción y al menos una foto. Sin foto el producto muestra solo la inicial del nombre.',
      },
      {
        title: 'Configura los métodos de pago',
        body:  'En Configuración → Métodos de pago activa los que aceptas. Estos aparecen en el checkout del cliente con tus datos de cobro reales.',
      },
      {
        title: 'El cliente hace el pedido por WhatsApp',
        body:  'El cliente explora el catálogo, agrega productos al carrito y confirma. El pedido llega automáticamente por WhatsApp con todos los detalles y se crea en el módulo Pedidos.',
      },
      {
        title: 'Gestiona los pedidos en el Kanban',
        body:  'Cada pedido entra al tablero Kanban en la columna Recibido y avanza por Preparando → Listo → Despachado según tu flujo de trabajo.',
      },
      {
        title: 'Comparte tu catálogo',
        body:  'Comparte la URL o el QR por WhatsApp, Instagram, o donde quieras. También puedes compartir la URL directa de cualquier producto.',
      },
      {
        title: 'Tu plantilla: genérica, premium o carta',
        body:  'Cada negocio tiene una plantilla de catálogo. La elige el equipo de ActivoPOS y tu enlace /c/tu-negocio no cambia al cambiarla. Más detalle en la guía «Plantillas del catálogo».',
      },
    ],
    faqs: [
      { q: 'Cambié el anuncio emergente (popup). ¿Lo verán quienes ya vieron el anterior?', a: 'Sí. Cada visitante lo ve una vez por anuncio: si cambias la imagen, el encabezado o el botón, es un anuncio nuevo y vuelve a salir una vez. Si solo cambias el retraso, no se repite.' },
      {
        q: '¿El catálogo tiene costo extra?',
        a: 'No. Está incluido en el plan Negocio Activo sin costo adicional. En el plan Gratis el catálogo digital no está disponible.',
      },
      {
        q: '¿Por qué no aparece mi producto en el catálogo?',
        a: 'Verifica: precio mayor a 0, "Visible en catálogo" activado, producto activo, y catálogo habilitado en Configuración.',
      },
      {
        q: '¿Los pedidos me llegan por WhatsApp?',
        a: 'Sí. Al confirmar el pedido se abre WhatsApp con un mensaje estructurado, y el pedido queda registrado en el Kanban de Pedidos para que lo gestiones.',
      },
      {
        q: '¿Puedo personalizar el catálogo con mi marca?',
        a: 'Sí. Sube tu logo, elige entre 10 temas visuales por segmento, y agrega hasta 3 banners de portada.',
      },
      {
        q: '¿Qué es el slug del catálogo?',
        a: 'Es la parte final de tu URL, por ejemplo activopos.com/catalogo/mi-boutique. Lo defines en Configuración → Catálogo Digital.',
      },
      {
        q: '¿El cliente puede ver el precio en bolívares?',
        a: 'Sí. Por defecto cada precio sale en USD y en Bs con la tasa BCV del día. Si en Configuración › Vender y cobrar › Precios y divisa enciendes «Precios en dólares, total en Bs», los productos se muestran solo en $ y el Bs aparece en el total del carrito, el checkout y el mensaje de WhatsApp.',
      },
      {
        q: '¿Puedo descargar un código QR de mi catálogo?',
        a: 'Sí, desde Configuración → Catálogo Digital. Imprímelo para tu local o compártelo por redes.',
      },
    ],
    tip: 'El stock del catálogo se actualiza solo — si se acaba un producto, nadie lo puede pedir.',
  },

  /* ── PEDIDOS ──────────────────────────────────────────── */
  pedidos: {
    title: 'Pedidos',
    steps: [
      {
        title: 'Recibe pedidos del catálogo',
        body:  'Cuando un cliente compra desde tu Catálogo Digital, el pedido entra automáticamente al Kanban en la columna Recibido.',
      },
      {
        title: 'Avanza el estado con drag & drop',
        body:  'Arrastra la tarjeta del pedido entre las columnas Recibido → Preparando → Listo → Despachado según avanza tu preparación.',
      },
      {
        title: 'Vigila el tiempo transcurrido',
        body:  'Cada tarjeta muestra hace cuánto llegó el pedido. Un indicador amarillo o rojo te alerta si un pedido lleva demasiado tiempo sin avanzar.',
      },
      {
        title: 'Notifica al cliente automáticamente',
        body:  'Al cambiar el estado de un pedido, el sistema puede enviar una notificación por WhatsApp al cliente con el nuevo estado.',
      },
      {
        title: 'Solicita el pago',
        body:  'Desde la tarjeta del pedido envía al cliente los datos de cobro del negocio (Pago Móvil, Zelle, etc.) por WhatsApp.',
      },
      {
        title: 'Cobra directamente desde el Kanban',
        body:  'Cuando el cliente confirma el pago, cóbralo directo desde la tarjeta del pedido sin tener que recrearlo en el POS.',
      },
    ],
    faqs: [
      {
        q: '¿De dónde salen los pedidos?',
        a: 'Todo pedido hecho por un cliente desde tu Catálogo Digital entra automáticamente al Kanban de Pedidos.',
      },
      {
        q: '¿Cómo sé si un pedido lleva mucho tiempo esperando?',
        a: 'La tarjeta muestra el tiempo transcurrido y cambia a amarillo o rojo según cuánto lleve sin avanzar de estado.',
      },
      {
        q: '¿Puedo cobrar un pedido sin pasar por el POS?',
        a: 'Sí, directamente desde la tarjeta del pedido en el Kanban.',
      },
      {
        q: '¿El cliente se entera cuando cambio el estado?',
        a: 'Sí, puede recibir una notificación automática por WhatsApp cuando avanzas el pedido a un nuevo estado.',
      },
    ],
    tip: 'Arrastra las tarjetas entre columnas — no necesitas abrir cada pedido para cambiar su estado.',
  },

  /* ── COTIZACIONES ─────────────────────────────────────── */
  cotizaciones: {
    title: 'Cotizaciones',
    steps: [
      {
        title: 'Crea la cotización',
        body:  'Desde el editor de dos paneles (igual que el POS) agrega productos de tu catálogo o ítems libres para cosas que no manejas en inventario.',
      },
      {
        title: 'Ítems libres sin producto',
        body:  'Si necesitas cotizar algo que no está en tu catálogo, agrega un ítem libre con nombre, cantidad y precio manual.',
      },
      {
        title: 'Genera el PDF',
        body:  'Descarga la cotización como PDF real, listo para enviar o imprimir, con tu logo y datos del negocio.',
      },
      {
        title: 'Envíala por WhatsApp',
        body:  'Comparte la cotización directamente por WhatsApp con los datos del cliente ya cargados en el mensaje.',
      },
      {
        title: 'Sigue el estado',
        body:  'La cotización avanza por los estados Borrador → Enviada → Aceptada → Cobrada según la respuesta del cliente.',
      },
      {
        title: 'Convierte a venta',
        body:  'Cuando el cliente acepta, convierte la cotización a venta real: se abre el POS con todos los ítems ya precargados, listo para cobrar.',
      },
    ],
    faqs: [
      {
        q: '¿Puedo cotizar algo que no tengo en mi catálogo?',
        a: 'Sí, con un ítem libre: escribe el nombre, la cantidad y el precio manualmente sin necesidad de crear el producto.',
      },
      {
        q: '¿Cómo convierto una cotización en venta?',
        a: 'Desde la cotización usa "Convertir a venta" — se abre el POS con los mismos ítems precargados para cobrar de inmediato.',
      },
      {
        q: '¿Puedo enviar la cotización por WhatsApp?',
        a: 'Sí, con un botón directo que arma el mensaje con los datos del cliente.',
      },
      {
        q: '¿Qué significan los estados de una cotización?',
        a: 'Borrador (en edición), Enviada (compartida con el cliente), Aceptada (el cliente confirmó) y Cobrada (ya se convirtió en venta pagada).',
      },
    ],
    tip: 'El editor de cotizaciones es igual al del POS — si sabes vender, ya sabes cotizar.',
  },

  /* ── CLIENTES ─────────────────────────────────────────── */
  clientes: {
    title: 'Clientes',
    steps: [
      {
        title: 'Registra el cliente',
        body:  'Nombre y teléfono son suficientes. La cédula es opcional pero recomendada para clientes a crédito.',
      },
      {
        title: 'Configura el tier de precio',
        body:  'Marca si el cliente es de tipo Divisa para que el POS le aplique automáticamente el precio Divisa de cada producto.',
      },
      {
        title: 'Vende a crédito',
        body:  'En el POS selecciona Crédito, elige el cliente y el plazo (7, 14, 21 o 30 días). El saldo y la fecha de vencimiento quedan en su ficha.',
      },
      {
        title: 'Registra abonos parciales',
        body:  'Cuando el cliente abona parte de su deuda, entra a su ficha y registra el pago con el método y el monto — no tiene que pagar todo de una vez.',
      },
      {
        title: 'Revisa el historial completo',
        body:  'Ve todas sus compras, pagos y saldo pendiente desde la ficha del cliente.',
      },
      {
        title: 'Envíale tus datos de cobro',
        body:  'Comparte por WhatsApp los datos de cobro del negocio (Pago Móvil, Zelle, etc.) directamente desde la ficha del cliente.',
      },
      {
        title: 'Recuérdale la deuda pendiente',
        body:  'Envía un recordatorio de deuda por WhatsApp con el monto y la fecha de vencimiento.',
      },
    ],
    faqs: [
      {
        q: '¿Puedo darle crédito sin registrar el cliente?',
        a: 'No. El crédito requiere cliente registrado para hacer seguimiento de la deuda y su plazo.',
      },
      {
        q: '¿Cómo veo quién me debe?',
        a: 'En Clientes filtra por Estado: Con deuda. Se ordena por monto pendiente.',
      },
      {
        q: '¿Puedo cobrar solo parte de la deuda?',
        a: 'Sí, con abonos parciales. El saldo se actualiza con cada pago registrado.',
      },
      {
        q: '¿Qué es el precio Divisa de un cliente?',
        a: 'Un tier configurado en su ficha que hace que el POS le aplique automáticamente un precio distinto al de detal.',
      },
    ],
    tip: 'Los clientes con crédito quedan registrados en Finanzas para su cobranza.',
  },

  /* ── PROVEEDORES ───────────────────────────────────────── */
  proveedores: {
    title: 'Proveedores',
    steps: [
      {
        title: 'Registra el proveedor',
        body:  'Ve a Proveedores → botón "Nuevo" y escribe el nombre, RIF y teléfono del proveedor.',
      },
      {
        title: 'Guarda para usarlo en Compras',
        body:  'Una vez guardado queda disponible para asignarlo al registrar una Compra.',
      },
      {
        title: 'Búscalo cuando crezca tu lista',
        body:  'Usa el buscador por nombre o RIF para encontrarlo rápido.',
      },
    ],
    faqs: [
      {
        q: '¿Puedo editar los datos de un proveedor?',
        a: 'Sí. Desde la lista de Proveedores, toca el proveedor y edita sus datos en cualquier momento.',
      },
      {
        q: '¿Qué pasa si borro un proveedor con compras registradas?',
        a: 'Las compras ya registradas quedan intactas en el historial, solo se pierde el vínculo para compras nuevas.',
      },
    ],
    tip: 'Búscalo por nombre o RIF cuando tu lista de proveedores crezca.',
  },

  /* ── COMPRAS ───────────────────────────────────────────── */
  compras: {
    title: 'Compras',
    steps: [
      {
        title: 'Crea una nueva compra',
        body:  'Ve a Proveedores → Compras → "Nueva Compra".',
      },
      {
        title: 'Elige proveedor y productos',
        body:  'Selecciona el proveedor y agrega los productos con su cantidad y costo real.',
      },
      {
        title: 'Marca el estado',
        body:  'Marca "Recibida" si ya tienes la mercancía, o "Pendiente" si quedaste a deber al proveedor.',
      },
      {
        title: 'El stock sube solo',
        body:  'Si la compra queda "Recibida", el stock de cada producto se actualiza automáticamente.',
      },
      {
        title: 'Anula si hubo un error',
        body:  'Anular una compra revierte automáticamente el stock que había subido y la deuda registrada en Cuentas por Pagar — es una operación atómica, todo o nada.',
      },
    ],
    faqs: [
      {
        q: '¿Qué diferencia hay entre compra y entrada manual de inventario?',
        a: 'La compra registra el costo real y el proveedor, y puede quedar como deuda (CxP). La entrada manual es solo un ajuste de stock sin esos datos.',
      },
      {
        q: '¿Qué pasa si anulo una compra por error?',
        a: 'La anulación revierte el stock y la deuda (CxP) generados por esa compra en una sola operación — no quedan datos sueltos.',
      },
      {
        q: '¿Puedo editar una compra ya recibida?',
        a: 'No directamente — si hay un error, anúlala y crea una nueva, o registra un ajuste de inventario para mantener el historial correcto.',
      },
    ],
    tip: 'Una compra pendiente aparece como deuda en Finanzas → Cuentas por Pagar.',
  },

  /* ── CAJA ─────────────────────────────────────────────── */
  caja: {
    title: 'Caja',
    steps: [
      {
        title: 'Abre la caja',
        body:  'Declara el monto inicial en efectivo, en USD y en Bs. La tasa BCV se registra en ese momento y no cambia durante la sesión.',
      },
      {
        title: 'Registra las ventas',
        body:  'El POS alimenta la caja automáticamente. No necesitas hacer nada manual.',
      },
      {
        title: 'Registra movimientos manuales',
        body:  'Entradas o salidas de efectivo que no son ventas (un retiro, un aporte) se registran con nota para que el cuadre sea exacto.',
      },
      {
        title: 'Declara el cierre',
        body:  'Cuenta el efectivo físico e ingresa el monto real. El sistema calcula la diferencia con lo esperado, por cajero.',
      },
      {
        title: 'Revisa el historial de aperturas y cierres',
        body:  'Consulta cada sesión de caja pasada con su cuadre, cajero responsable y diferencia registrada.',
      },
      {
        title: 'Con el Modo Caja',
        body:  'En el POS ves arriba «Caja abierta · quién · desde qué hora» y, en la lista, las cuentas abiertas, los pedidos web por cobrar y lo «Cobradas hoy» con su total. La caja es la única que cobra: los meseros solo toman pedidos.',
      },
    ],
    faqs: [
      {
        q: '¿Puedo tener la caja abierta varios días?',
        a: 'Sí, pero se recomienda cerrar diario para tener control preciso de cada jornada.',
      },
      {
        q: '¿Qué pasa si hay diferencia en el efectivo?',
        a: 'El sistema registra el sobrante o faltante por cajero. Queda documentado en el historial de cierres.',
      },
      {
        q: '¿La tasa BCV cambia durante el día?',
        a: 'No. La tasa se congela al abrir la caja y se mantiene hasta el cierre.',
      },
      {
        q: '¿Cómo registro un retiro de efectivo que no es una venta?',
        a: 'Con un movimiento manual de salida, con nota — queda reflejado en el cuadre del cierre.',
      },
      {
        q: '¿Un reembolso por devolución baja el efectivo de la caja?',
        a: 'Solo si se devolvió en efectivo. Un reembolso por Pago Móvil, Zelle u otro método no cambia el efectivo esperado.',
      },
    ],
    tip: 'Haz cortes de caja al mediodía si manejas mucho efectivo.',
  },

  /* ── FINANZAS ─────────────────────────────────────────── */
  finanzas: {
    title: 'Finanzas',
    steps: [
      {
        title: 'Revisa el estado de resultados',
        body:  'Ventas, costos y gastos del período con barras visuales que muestran de un vistazo si el negocio gana o pierde.',
      },
      {
        title: 'Consulta tu punto de equilibrio',
        body:  'El sistema proyecta si llegarás al punto de equilibrio antes de fin de mes según tu ritmo de ventas actual.',
      },
      {
        title: 'Registra gastos fijos y variables',
        body:  'Clasifica luz, agua, empleados, alquiler u otros gastos en categorías propias que tú defines.',
      },
      {
        title: 'Registra las compras',
        body:  'Mercancía que entra con su costo real. Esto actualiza el inventario y el costo de ventas.',
      },
      {
        title: 'Revisa CxC y CxP en un solo lugar',
        body:  'Cuentas por cobrar (lo que te deben) y cuentas por pagar (lo que debes) juntas, sin tener que ir a dos módulos distintos.',
      },
      {
        title: 'Exporta para tu contador',
        body:  'Excel con todo el detalle de ingresos, costos y gastos del período seleccionado.',
      },
    ],
    faqs: [
      {
        q: '¿Cuál es la diferencia entre gasto y compra?',
        a: 'Compra aumenta el inventario (mercancía). Gasto es operativo: luz, agua, empleados.',
      },
      {
        q: '¿En qué moneda se registra todo?',
        a: 'En USD. Los Bs se calculan automáticamente con la tasa del momento.',
      },
      {
        q: '¿Qué es el punto de equilibrio?',
        a: 'El monto de ventas necesario para cubrir tus costos y gastos del período. Finanzas te proyecta si lo alcanzarás antes de fin de mes.',
      },
      {
        q: '¿Por qué mi utilidad es diferente al efectivo en caja?',
        a: 'La utilidad incluye ventas a crédito aún no cobradas y excluye salidas de efectivo no operativas.',
      },
    ],
    tip: 'Cobra las deudas desde el perfil del cliente o desde Finanzas directamente.',
  },

  /* ── REPORTES ─────────────────────────────────────────── */
  reportes: {
    title: 'Reportes',
    steps: [
      {
        title: 'Selecciona el período',
        body:  'Hoy, esta semana, este mes o define un rango de fechas personalizado.',
      },
      {
        title: 'Analiza las ventas',
        body:  'Total de ventas, desglose por método de pago y ranking de productos más vendidos.',
      },
      {
        title: 'Revisa reportes de inventario y caja',
        body:  'Además del reporte de ventas, consulta el estado del inventario y el historial de caja del período elegido.',
      },
      {
        title: 'Recibe el reporte mensual automático',
        body:  'Al cierre de cada mes, el sistema genera un reporte mensual automático y te avisa en el dashboard cuando está listo.',
      },
      {
        title: 'Exporta',
        body:  'Excel o PDF con todo el detalle para tu archivo o contador.',
      },
    ],
    faqs: [
      {
        q: '¿Puedo ver reportes de días anteriores?',
        a: 'Sí. Usa el selector de fechas para cualquier período pasado.',
      },
      {
        q: '¿El reporte mensual se genera solo?',
        a: 'Sí, automáticamente al cierre de cada mes, con un aviso en el dashboard cuando está disponible.',
      },
      {
        q: '¿Por qué la utilidad es diferente al efectivo en caja?',
        a: 'La utilidad incluye ventas a crédito. El efectivo solo cuenta lo cobrado en físico.',
      },
    ],
    tip: 'Filtra por cajero para ver el rendimiento de cada empleado.',
  },

  /* ── ANALYTICS — PULSO DEL NEGOCIO ────────────────────── */
  analytics: {
    title: 'Analytics — Pulso del Negocio',
    steps: [
      {
        title: 'Elige el período',
        body:  'Semana, Mes o Trimestre. Cada período recalcula todas las métricas y comparativas.',
      },
      {
        title: 'Compara contra el período anterior',
        body:  'Ve si vendiste más o menos que la semana, mes o trimestre pasado, con la variación en porcentaje.',
      },
      {
        title: 'Revisa tus productos con tendencia',
        body:  'Los productos más vendidos del período, con una indicación de si su venta está subiendo o bajando respecto al anterior.',
      },
      {
        title: 'Analiza el desglose por método de pago',
        body:  'Cuánto de tus ventas entró por Pago Móvil, Zelle, efectivo, etc. — útil para saber qué método priorizar.',
      },
      {
        title: 'Descubre tu mejor día de la semana',
        body:  'El sistema identifica qué día de la semana vendes más, como insight para planificar personal o promociones.',
      },
    ],
    faqs: [
      {
        q: '¿Qué diferencia hay entre Analytics y Reportes?',
        a: 'Reportes te da el detalle transaccional exportable. Analytics te da comparativas, tendencias e insights del comportamiento de tu negocio.',
      },
      {
        q: '¿Qué períodos puedo comparar?',
        a: 'Semana, Mes o Trimestre, siempre contra el período inmediatamente anterior equivalente.',
      },
      {
        q: '¿Cómo sé qué producto está creciendo?',
        a: 'La sección de productos con tendencia marca si la venta de cada producto sube o baja respecto al período anterior.',
      },
    ],
    tip: 'Usa el insight del mejor día de la semana para planificar tus promociones o refuerzos de personal.',
  },

  /* ── DEVOLUCIONES ──────────────────────────────────────── */
  devoluciones: {
    title: 'Devoluciones',
    steps: [
      {
        title: 'Busca el ticket a revertir',
        body:  'En Historial de ventas escribe lo que recuerdes: el producto («cloudmonster black»), su SKU o código, el ticket, el cliente, su teléfono o cédula, o la referencia del pago. Si no aparece, toca «Buscar en todo el historial» (o el período «Todo»).',
      },
      {
        title: 'Selecciona los ítems a devolver',
        body:  'Marca qué productos del ticket se devuelven — no tiene que ser la venta completa.',
      },
      {
        title: 'Confirma la devolución',
        body:  'Ingresa el motivo y confirma. Puedes elegir si el stock devuelto se restaura al inventario o no (por ejemplo, si el producto llegó dañado).',
      },
      {
        title: 'Revisa el historial',
        body:  'Cada devolución queda registrada con su estado: Aprobada, Rechazada o Pendiente.',
      },
    ],
    faqs: [
      {
        q: '¿Cómo encuentro en qué ticket se vendió un producto?',
        a: 'En Historial de ventas escribe el nombre del producto (no hace falta completo ni en orden), su SKU o su código de barras. Salen las ventas que lo tienen y, arriba, cuántas unidades se vendieron en el período. Con «Todo» buscas en toda la historia del negocio.',
      },
      {
        q: '¿Puedo devolver solo parte de una venta?',
        a: 'Sí. El flujo de 3 pasos te permite elegir exactamente qué ítems del ticket se devuelven, no la venta completa obligatoriamente.',
      },
      {
        q: '¿El stock siempre se restaura?',
        a: 'No es automático — puedes elegir si restaurar el stock o no, según si el producto devuelto sigue siendo vendible.',
      },
      {
        q: '¿El cliente pierde el pago al devolver?',
        a: 'El reembolso no queda registrado automáticamente en el sistema. Si ya cobraste, coordina el reembolso por fuera.',
      },
      {
        q: '¿Qué significan los estados de una devolución?',
        a: 'Aprobada (procesada), Rechazada (no se aceptó) o Pendiente (en revisión).',
      },
    ],
    tip: 'El flujo de devolución es de 3 pasos: buscar el ticket, elegir los ítems, y confirmar.',
  },

  /* ── TU DÍA ────────────────────────────────────────────── */
  ['tu-dia']: {
    title: 'Tu Día',
    steps: [
      {
        title: 'Lee el resumen narrativo diario',
        body:  'Un resumen generado con IA de cómo va tu negocio hoy, redactado en lenguaje natural en vez de solo números.',
      },
      {
        title: 'Compara ventas contra ayer',
        body:  'El resumen menciona si hoy vas mejor o peor que el mismo momento de ayer.',
      },
      {
        title: 'Revisa tu producto estrella del mes',
        body:  'El resumen destaca cuál producto está liderando las ventas del mes.',
      },
      {
        title: 'Recibe alertas de cobros pendientes',
        body:  'Si tienes cuentas por cobrar próximas a vencer, el resumen te lo recuerda.',
      },
    ],
    faqs: [
      {
        q: '¿Con qué frecuencia se actualiza Tu Día?',
        a: 'Cada 2 horas, con datos reales de tu negocio hasta ese momento.',
      },
      {
        q: '¿Tu Día reemplaza a Reportes?',
        a: 'No. Tu Día es un resumen narrativo rápido para el día a día; Reportes te da el detalle exportable completo.',
      },
    ],
    tip: 'Tu Día se actualiza cada 2 horas — revísalo en la mañana y de nuevo en la tarde.',
  },

  /* ── CONFIGURACIÓN ────────────────────────────────────── */
  configuracion: {
    title: 'Configuración',
    steps: [
      {
        title: 'Datos del negocio',
        body:  'Nombre, logo, dirección, ciudad, teléfono y redes sociales. El logo aparece en el catálogo, tickets y reportes.',
      },
      {
        title: 'Configura tus métodos de cobro',
        body:  'Pago Móvil (banco, teléfono, cédula y titular), Zelle (email y titular), Binance/USDT (wallet o ID) y Efectivo USD/Bs. Estos datos se usan automáticamente en Pedidos, Cotizaciones y Clientes al compartir cómo pagarte.',
      },
      {
        title: 'Punto de venta: Modo Caja y Modo mesero',
        body:  `Vender y cobrar › Punto de venta tiene dos interruptores.\n${MODO_CAJA_INFO.nombre}: ${MODO_CAJA_INFO.cambia}\n${MODO_MESERO_INFO.nombre}: ${MODO_MESERO_INFO.cambia} Necesita el Modo Caja encendido.`,
      },
      {
        title: 'Impresión térmica por equipo',
        body:  'Impresión › «Impresora de este equipo»: instala QZ Tray (la guía está ahí, incluido el archivo override.crt para que no pregunte cada vez), elige la impresora y enciende «Imprimir ticket térmico en este equipo». Se guarda en cada computadora. Sin esto el ticket se abre en el navegador.',
      },
      {
        title: 'Personaliza el ticket',
        body:  'Impresión › «Qué imprime el ticket»: imprimir al cobrar, abrir el cajón, logo, QR al catálogo, «Ticket simple» (solo el total en $ y Bs, la tasa y el método), Instagram del negocio y, en Modo Caja, la cuenta junto con la comanda. Si tu impresora saca letras raras, usa la codificación «Sin acentos».',
      },
      {
        title: 'Precios y divisa',
        body:  'Cómo cobras (Bs, $ o ambos), precio Divisa, descuento por pago en divisa y «Precios en dólares, total en Bs» para el catálogo.',
      },
      {
        title: 'Catálogo Digital',
        body:  'Activa el catálogo, define tu slug, sube la foto de portada y elige el tema visual de tu marca.',
      },
      {
        title: 'Usuarios y roles',
        body:  `Agrega administradores, cajeros y, con el Modo mesero, meseros de tableta. Al elegir el rol ves a dónde entra, qué puede y qué no. Según tu plan: Gratis ${PLAN_LIMITS.gratis.users} usuario, Negocio Activo hasta ${PLAN_LIMITS.negocio_activo.users}.`,
      },
    ],
    faqs: [
      {
        q: '¿Cómo cambio el logo?',
        a: 'Configuración → Datos del negocio → toca el logo actual y sube la imagen nueva.',
      },
      {
        q: '¿Dónde configuro Pago Móvil, Zelle o Binance?',
        a: 'Configuración → Vender y cobrar → Medios de cobro. Esos mismos datos se reutilizan automáticamente en Pedidos, Cotizaciones y Clientes cuando compartes cómo cobrar.',
      },
      {
        q: '¿Qué impresoras térmicas soporta?',
        a: 'Impresoras de 58mm y 80mm conectadas a la computadora, a través de QZ Tray. Lo configuras en Configuración › Tickets e impresión.',
      },
      {
        q: '¿Cómo pongo el ticket simple?',
        a: 'Configuración › Tickets e impresión › «Qué imprime el ticket» › enciende «Ticket simple». Sale sin la lista de productos: solo el total en $ y en Bs, la tasa y el método de pago.',
      },
      {
        q: '¿Por qué imprime en el navegador?',
        a: 'Porque ese equipo no tiene encendida la impresión térmica. Configuración › Tickets e impresión › «Impresora de este equipo»: QZ Tray abierto, impresora elegida e interruptor encendido.',
      },
      {
        q: '¿Puedo cambiar la plantilla de mi catálogo?',
        a: 'La plantilla (genérica, premium o carta) la cambia el equipo de ActivoPOS desde su panel. Pídelo por soporte; tu enlace /c/tu-negocio no cambia.',
      },
      {
        q: '¿Puedo tener varios usuarios?',
        a: `Sí. Gratis: ${PLAN_LIMITS.gratis.users} usuario. Negocio Activo: hasta ${PLAN_LIMITS.negocio_activo.users}, con permisos según su rol.`,
      },
      {
        q: '¿Cómo cambio el color del catálogo?',
        a: 'Configuración → Catálogo Digital → Color principal. El catálogo adopta ese color en botones, chips y acentos.',
      },
    ],
    tip: 'El tema oscuro/claro se cambia desde Apariencia y aplica al instante.',
  },

  /* ── CONFIGURACIÓN POR SECCIÓN ─────────────────────────── */
  // Una entrada por sección del menú de Configuración (src/app/(dashboard)/configuracion/secciones.ts, campo `ayuda`).
  'config-negocio': {
    title: 'Datos del negocio',
    steps: [
      { title: 'Un solo logo', body: 'El logo que subes aquí es el que usan el catálogo, la carta, los tickets y los reportes. No hay otro logo que mantener.' },
      { title: 'Un solo teléfono', body: 'El teléfono del negocio es también su WhatsApp: los pedidos del catálogo abren ese número, y en Medios de cobro › Pago Móvil puedes usarlo con «WhatsApp del negocio».' },
      { title: 'Guardar', body: 'Al cambiar un dato aparece abajo la barra «Guardar cambios». Si sales de la sección sin guardar, el sistema te avisa.' },
    ],
    faqs: [
      { q: '¿Dónde está el título del catálogo?', a: 'En Catálogo y carta › Textos y horario.' },
      { q: '¿Dónde quedó el tipo de documento (ticket o factura)?', a: 'En Tickets e impresión, junto con lo que se imprime.' },
    ],
    tip: 'Busca cualquier ajuste con el buscador arriba del menú de Configuración.',
  },
  'config-tasa': {
    title: 'Tasa del dólar',
    steps: [
      { title: 'BCV automática', body: 'Por defecto se usa la tasa oficial del BCV y se actualiza sola cada hora.' },
      { title: 'Manual por el día', body: 'Elige «Manual», escribe la tasa y guarda. Vale solo hoy (hora de Caracas): mañana vuelve sola a la BCV. «Volver a BCV ahora» la suelta antes.' },
    ],
    faqs: [{ q: '¿Si no hay tasa se bloquea la venta?', a: 'No. Se usa la última tasa guardada.' }],
    tip: 'La tasa manual vence sola a medianoche (hora de Caracas).',
  },
  'config-punto-venta': {
    title: 'Punto de venta',
    steps: [
      { title: MODO_CAJA_INFO.nombre, body: MODO_CAJA_INFO.cambia },
      { title: MODO_MESERO_INFO.nombre, body: `${MODO_MESERO_INFO.cambia} Necesita el Modo Caja encendido. Los meseros se crean en Equipo y accesos.` },
      { title: 'Favoritos', body: 'La primera pestaña del POS. Mixto, Automático o Manual; el orden de los fijados se cambia aquí con subir y bajar.' },
      { title: 'Tickets abiertos', body: 'Cuántas ventas puede tener pausadas un cajero en el POS de pestañas. Con el Modo Caja el límite es 50.' },
    ],
    faqs: [{ q: '¿Dónde creo el mesero?', a: 'Configuración › Equipo y accesos › «Agregar usuario» › rol «Mesero (tableta)».' }],
    tip: 'Los interruptores se guardan al instante; el límite de tickets, con la barra de abajo.',
  },
  'config-cobros': {
    title: 'Medios de cobro',
    steps: [
      { title: 'Medios de pago', body: 'Activa, ordena y crea las formas de pago que ve la caja.' },
      { title: 'Datos de cobro', body: 'Banco, teléfono, cédula y titular de Pago Móvil, Zelle y USDT. Se usan al compartir cómo pagarte desde Pedidos, Cotizaciones y Clientes.' },
    ],
    faqs: [{ q: '¿Qué métodos cuentan como divisa?', a: 'Se marcan en Vender y cobrar › Precios y divisa › Métodos divisa. Solo aparecen los métodos en dólares.' }],
    tip: 'Los datos de cobro se reutilizan en Pedidos, Cotizaciones y Clientes.',
  },
  'config-precios': {
    title: 'Precios y divisa',
    steps: [
      { title: 'Cobras en', body: 'Bs y $, solo Bs o solo $. Decide si hay precio Divisa y Cashea.' },
      { title: 'Métodos divisa', body: 'Solo se listan los métodos en dólares: un método en bolívares nunca activa el precio ni el descuento por pago en divisa.' },
      { title: 'Descuento por pago en divisa', body: 'Línea opcional en el cobro del POS al elegir un método divisa. Nunca impide cobrar.' },
    ],
    faqs: [{ q: '¿Dónde está la plantilla del catálogo?', a: 'En Catálogo y carta › Plantilla del catálogo.' }],
    tip: 'Los cambios se aplican al catálogo, la ficha, el carrito y el POS.',
  },
  'config-permisos': {
    title: 'Permisos de caja',
    steps: [
      { title: 'Precios sin PIN', body: 'Encendido: los cajeros cambian el precio de un ítem sin pedir autorización. Se guarda al tocarlo.' },
      { title: 'Descuento máximo', body: 'Hasta ese porcentaje basta el PIN de un cajero; por encima hace falta un administrador. 0 = solo administradores.' },
    ],
    faqs: [{ q: '¿Dónde cambio el PIN de seguridad?', a: 'En Equipo y accesos › PIN de seguridad.' }],
    tip: 'Ante la duda, deja el descuento máximo en 0: solo un administrador autoriza.',
  },
  'config-impresion': {
    title: 'Tickets e impresión',
    steps: [
      { title: 'Tipo de documento', body: 'Ticket térmico (tiendas) o factura de servicio (talleres, clínicas).' },
      { title: 'Qué imprime el ticket', body: 'Prefijo, pie, montos en Bs y divisas, logo, QR, ticket simple y más.' },
      { title: 'Impresora de este equipo', body: 'QZ Tray y la impresora térmica. Se guarda en cada computadora.' },
    ],
    faqs: [{ q: '¿Por qué imprime en el navegador?', a: 'Porque ese equipo no tiene encendida la impresión térmica en «Impresora de este equipo».' }],
    tip: 'La impresora se configura en cada computadora; el contenido del ticket, una vez para todo el negocio.',
  },
  'config-plantilla': {
    title: 'Plantilla del catálogo',
    steps: [{ title: 'Elige el diseño', body: 'Clásica, Premium o Carta. Tu enlace no cambia.' }],
    faqs: [{ q: '¿Pierdo mis productos al cambiar?', a: 'No. Cambia solo cómo se ven.' }],
    tip: 'Puedes volver a la plantilla anterior cuando quieras.',
  },
  'config-vitrina': {
    title: 'Textos y horario',
    steps: [
      { title: 'Textos', body: 'Título, descripción, moneda visible e Instagram del catálogo público. No cambian el POS ni los tickets.' },
      { title: 'Horario', body: 'Con el horario semanal el catálogo muestra Abierto o Cerrado (hora de Caracas).' },
    ],
    faqs: [{ q: '¿Dónde está el logo?', a: 'En Mi negocio › Datos del negocio. Es el mismo para todo.' }],
    tip: 'El horario semanal decide el Abierto/Cerrado; el texto de horario es solo informativo.',
  },
  'config-carta': {
    title: 'Carta',
    steps: [
      { title: 'Pedidos y diseño', body: 'Pausa los pedidos, elige estilo y acento de la carta.' },
      { title: 'Horario y portadas', body: 'Horario por día y portadas en carrusel. El logo se cambia en Mi negocio › Datos del negocio.' },
    ],
    faqs: [{ q: '¿Los pedidos van directo a cocina?', a: 'No. Entran a Pedidos y van a cocina tras confirmar el pago o autorizar el crédito.' }],
    tip: 'Pausa los pedidos si la cocina se satura: la carta sigue visible.',
  },
  'config-kit200k': {
    title: 'Kit 200K',
    steps: [
      { title: 'Telón o venta', body: 'Con «Venta del kit abierta» apagada, el público ve el telón (Muy pronto) y el maillot no se muestra en ninguna parte. Al encenderla aparece la tienda del kit.' },
      { title: 'Enlace del menú', body: 'Con «Mostrar enlace en el menú», la tienda muestra un enlace que lleva al telón con el texto que escribas (por ejemplo «Próximamente: Maillot 2027»). El telón tiene un botón para volver a la tienda. Al abrir la venta, el enlace pasa a decir «200K» solo.' },
      { title: 'Vista previa', body: 'El enlace privado de vista previa (7 días) te deja probar el kit sin quitar el telón.' },
    ],
    faqs: [{ q: '¿Cómo revelo el maillot?', a: 'Sube las fotos reales del kit y enciende «Venta del kit abierta». No hace falta tocar nada más.' }],
    tip: 'Deja el enlace del menú encendido durante la campaña: genera expectativa y lleva a «Avísame cuando se revele».',
  },
  'config-equipo': {
    title: 'Equipo y accesos',
    steps: [
      { title: 'Usuarios de todos los roles', body: 'Una sola lista con filtro por rol. Administrador y Cajero siempre; Mesero (tableta) con el Modo mesero; Mesonero y Cocinero con el módulo Restaurante; Operador de reservas con Reservas.' },
      { title: 'PIN de tableta', body: 'Con el módulo Restaurante, cajeros, meseros, mesoneros y cocineros pueden tener un PIN de 4 números para entrar tocando su nombre en una tableta del local. El mesero cae directo en /mesero.' },
      { title: 'Tabletas del local', body: 'Registra aquí la tableta (una vez, desde ese equipo) y revócala si se pierde.' },
      { title: 'PIN de seguridad y tu contraseña', body: 'El PIN del negocio protege anulaciones, ajustes y cierre de caja. Tu contraseña es la de tu propio usuario.' },
    ],
    faqs: [
      { q: '¿Por qué no aparece el rol Mesero?', a: 'Porque el Modo mesero está apagado. Enciéndelo en Vender y cobrar › Punto de venta.' },
      { q: '¿Qué pasó con la página Usuarios?', a: 'Ahora vive aquí, con todas sus funciones: crear, editar, desactivar, eliminar y PIN.' },
    ],
    tip: 'Filtra la lista por rol para encontrar rápido a tu personal.',
  },

  /* ── USUARIOS ──────────────────────────────────────────── */
  usuarios: {
    title: 'Usuarios',
    steps: [
      {
        title: 'Crea el usuario',
        body:  'Configuración › Equipo y accesos › «Agregar usuario». Nombre, correo y contraseña.',
      },
      {
        title: 'Elige el rol',
        body:  'Al elegirlo ves en una línea a dónde entra, qué puede y qué no. Administrador y Cajero siempre; Mesero (tableta) con el Modo mesero encendido; Mesonero y Cocinero con el módulo Restaurante; Operador de reservas con Reservas.',
      },
      {
        title: 'Todos entran por la misma puerta',
        body:  `Cada usuario inicia sesión en ${LOGIN_UNICO} y el sistema lo lleva a su pantalla según el rol. La tabla completa está en la guía «Roles y accesos».`,
      },
      {
        title: 'PIN para la tableta del local',
        body:  'Con el módulo Restaurante, cajeros, meseros, mesoneros y cocineros pueden tener un PIN de 4 números para entrar tocando su nombre en la tableta del local.',
      },
      {
        title: 'Activa o desactiva usuarios',
        body:  'Desactiva un usuario para quitarle el acceso sin borrar su historial de ventas ni perder la trazabilidad.',
      },
    ],
    faqs: [
      {
        q: '¿Cuántos usuarios puedo tener?',
        a: `Según tu plan: Gratis ${PLAN_LIMITS.gratis.users} usuario, Negocio Activo hasta ${PLAN_LIMITS.negocio_activo.users}.`,
      },
      {
        q: '¿Qué ve el cajero?',
        a: `Entra en ${ROLES_INFO.cashier.entra}. Puede: ${ROLES_INFO.cashier.puede}. No puede: ${ROLES_INFO.cashier.noPuede}.`,
      },
      {
        q: '¿Dónde entra el mesero?',
        a: `En ${ROLES_INFO.mesero.entra}, y solo ahí. Puede: ${ROLES_INFO.mesero.puede}. No puede: ${ROLES_INFO.mesero.noPuede}.`,
      },
      {
        q: '¿Por qué no me aparece el rol Mesero?',
        a: 'Porque el Modo mesero está apagado. Enciéndelo en Configuración › Vender y cobrar › Punto de venta (necesita el Modo Caja) y vuelve a Configuración › Equipo y accesos.',
      },
      {
        q: '¿Puedo desactivar un usuario sin borrarlo?',
        a: 'Sí. Desactívalo desde su ficha para quitarle el acceso sin perder su historial de ventas.',
      },
    ],
    tip: 'Cambia la contraseña de un cajero desde su perfil si se la olvida.',
  },

  /* ── MODO MESERO ───────────────────────────────────────── */
  // settings.pos_modo_mesero sobre el Modo Caja (lib/pos-modo-mesero.ts). Rol `mesero`: MESERO_ALLOWED en middleware.ts.
  mesero: {
    title: 'Modo mesero',
    steps: [
      {
        title: 'Qué es',
        body:  `${MODO_MESERO_INFO.cambia} No hay datos aparte: lo que abre el mesero aparece solo en «Cuentas de hoy» de la caja, y al revés.`,
      },
      {
        title: 'Cómo se activa',
        body:  '1. Configuración › Vender y cobrar › Punto de venta.\n2. Enciende «Modo Caja restaurante».\n3. Enciende «Modo mesero en tableta».\nSin los dos, la pantalla /mesero no existe.',
      },
      {
        title: 'Crea el usuario mesero',
        body:  'Configuración › Equipo y accesos › «Agregar usuario» › rol «Mesero (tableta)». Entra con su correo y clave, o con su PIN en una tableta del local, y llega directo a /mesero. Administradores y cajeros también pueden usar /mesero.',
      },
      {
        title: 'Toma el pedido',
        body:  '1. «Nueva» y escribe la mesa o el nombre (es obligatorio).\n2. Toca los productos.\n3. Agrega una nota por plato si hace falta (sin cebolla, término medio).',
      },
      {
        title: 'Marcha a cocina',
        body:  '«Marchar» manda lo nuevo a cocina. Lo ya marchado queda marcado «en cocina» y no se puede bajar desde la tableta.',
      },
      {
        title: 'Pide la cuenta',
        body:  '«Pedir la cuenta» avisa a la caja: la cuenta sale marcada para cobrar. La caja cobra; la cuenta cobrada desaparece de la tableta.',
      },
      {
        title: 'Arma la cuenta (menú «Cuenta»)',
        body:  '«Cuenta», arriba a la derecha de la cuenta abierta:\n1. «Separar cuenta»: eliges qué platos salen y los pasas a una cuenta nueva (Mesa 4 · Ana).\n2. «Partes iguales»: eliges en cuántas partes y ves cuánto paga cada una en $ y Bs; la caja recibe la cuenta pedida en esas partes y cobra.\n3. «Mover platos»: pasa platos a otra cuenta abierta (lo ya marchado viaja con ellos, cocina no lo repite).\n4. «Renombrar»: cambia la mesa o el nombre.\nNada de eso cobra. El dueño lo apaga en Configuración › Vender y cobrar › Punto de venta › «El mesero puede dividir y mover cuentas».',
      },
      {
        title: 'Qué NO puede hacer el mesero',
        body:  `${ROLES_INFO.mesero.noPuede.charAt(0).toUpperCase()}${ROLES_INFO.mesero.noPuede.slice(1)}. Todo eso es de la caja.`,
      },
    ],
    faqs: [
      {
        q: '¿Cómo activo el modo mesero?',
        a: 'Configuración › Vender y cobrar › Punto de venta: primero «Modo Caja restaurante» y luego «Modo mesero en tableta». Después crea los meseros en Configuración › Equipo y accesos.',
      },
      {
        q: '¿Dónde entra el mesero?',
        a: `En ${LOGIN_UNICO} con su correo y clave; el sistema lo lleva a ${ROLES_INFO.mesero.entra}. No ve nada más del negocio.`,
      },
      {
        q: '¿El mesero puede cobrar?',
        a: 'No. El mesero toma pedidos, marcha y pide la cuenta. Cobrar, descontar, cambiar precios y anular lo marchado es de la caja.',
      },
      {
        q: '¿El mesero puede dividir o mover una cuenta?',
        a: 'Sí, si el dueño lo deja encendido (viene encendido): en la tableta, menú «Cuenta» › Separar cuenta, Partes iguales, Mover platos o Renombrar. Partes iguales no cobra: pide la cuenta en esas partes y la caja cobra. Se apaga en Configuración › Vender y cobrar › Punto de venta › «El mesero puede dividir y mover cuentas».',
      },
      {
        q: '¿Dónde salgo o cambio de usuario en la tableta?',
        a: 'Arriba a la derecha, en la barra azul: «Salir» (en la tableta del local dice «Cambiar de usuario»). En la tableta vertical es el ícono de la puerta.',
      },
      {
        q: '¿Dónde están todas las categorías?',
        a: 'Van en una sola fila: deslízala con el dedo o toca la flecha del borde. «Favoritos» y «Todo» siempre están al inicio. Mientras escribes en el buscador con el teclado abierto, la fila se esconde para dejarle espacio a los resultados.',
      },
      {
        q: '¿Es lo mismo que el Mesonero del módulo Restaurante?',
        a: `No. El Mesonero trabaja el Salón con plano de mesas del módulo Restaurante (${ROLES_INFO.waiter.entra}). El Mesero (tableta) trabaja sobre las cuentas del Modo Caja en /mesero, sin módulo aparte.`,
      },
      {
        q: '¿Puede borrar un plato?',
        a: 'Solo lo que todavía no marchó. Lo que ya está en cocina lo anula la caja, con la merma si aplica.',
      },
    ],
    tip: `${MODO_MESERO_INFO.encabezado}: ${MODO_MESERO_INFO.lema}.`,
  },

  /* ── ROLES Y ACCESOS ───────────────────────────────────── */
  // Generado desde src/lib/roles-info.ts: una sola fuente para esta guía y la línea de rol en Usuarios.
  accesos: {
    title: 'Roles y accesos',
    steps: [
      {
        title: 'Una sola puerta de entrada',
        body:  `Todos inician sesión en ${LOGIN_UNICO}. El sistema lleva a cada uno a su pantalla según su rol, y bloquea lo que su rol no permite. Si tu negocio tiene dominio propio, el panel igual abre en activopos.com.`,
      },
      ...ROLES_ORDEN.map(rol => {
        const r = ROLES_INFO[rol]
        return {
          title: r.nombre,
          body:  `Entra en: ${r.entra}. ${r.entraDetalle}\nPuede: ${r.puede}.\nNo puede: ${r.noPuede}.${r.requiere ? `\nRequiere: ${r.requiere}.` : ''}`,
        }
      }),
    ],
    faqs: [
      {
        q: '¿Qué ve el cajero?',
        a: `Puede: ${ROLES_INFO.cashier.puede}. No puede: ${ROLES_INFO.cashier.noPuede}.`,
      },
      {
        q: '¿Dónde entra el mesero?',
        a: `En ${ROLES_INFO.mesero.entra}. ${ROLES_INFO.mesero.entraDetalle}`,
      },
      {
        q: '¿Quién enciende los módulos Restaurante o Reservas?',
        a: 'El equipo de ActivoPOS, según tu plan. Los interruptores del POS (Modo Caja y Modo mesero) los enciende el administrador del negocio.',
      },
      {
        q: '¿Qué pasa si un usuario abre una página que no le toca?',
        a: 'El sistema lo devuelve a su pantalla de inicio. Nada se le muestra.',
      },
    ],
    tip: 'Al crear o editar un usuario, la línea bajo el rol te recuerda a dónde entra, qué puede y qué no.',
  },

  /* ── PLANTILLAS DEL CATÁLOGO ───────────────────────────── */
  // businesses.catalog_template ('generic' | 'premium' | 'carta', lib/plantillas.ts); dominios propios en lib/custom-domains.ts.
  plantillas: {
    title: 'Plantillas del catálogo',
    steps: [
      {
        title: 'Genérica',
        body:  'La tienda estándar: portada, categorías, productos con foto y carrito que termina en WhatsApp. Se personaliza en Configuración › Catálogo y carta › Tema visual.',
      },
      {
        title: 'Premium',
        body:  'Una vitrina más editorial: portada con secciones (Landing), Colecciones y Marcas, que se arman en Configuración.',
      },
      {
        title: 'Carta',
        body:  'Para restaurantes: un menú. Se configura en la pestaña «Carta» de Configuración (las de Tema, Landing, Colecciones, Marcas y Envíos se ocultan). Los pedidos de la carta no van a cocina solos: entran a Pedidos y van a cocina cuando alguien confirma el pago o autoriza el crédito.',
      },
      {
        title: 'Precios en $ y total en Bs',
        body:  'Por defecto cada precio muestra $ y Bs. En Configuración › Vender y cobrar › Precios y divisa, «Precios en dólares, total en Bs» deja los productos solo en $ y el Bs en el total del carrito, el checkout y WhatsApp. El POS, la caja y los reportes no cambian.',
      },
      {
        title: 'Un solo enlace',
        body:  'Tu catálogo vive en activopos.com/c/tu-negocio con cualquier plantilla: cambiar de plantilla no rompe el enlace que ya compartiste.',
      },
      {
        title: 'Dominio propio',
        body:  'Un negocio puede tener su dominio (tunegocio.com) mostrando la plantilla premium o carta. Lo configura el equipo de ActivoPOS; el panel y el login siguen en activopos.com.',
      },
      {
        title: 'Quién cambia la plantilla',
        body:  'El equipo de ActivoPOS, desde su panel. El dueño del negocio cambia el contenido (productos, fotos, textos, colores, precios), no la plantilla.',
      },
    ],
    faqs: [
      {
        q: '¿Cómo cambio de plantilla?',
        a: 'Pídelo por soporte: la plantilla la cambia el equipo de ActivoPOS. Tu enlace no cambia.',
      },
      {
        q: '¿Puedo usar mi propio dominio?',
        a: 'Sí, con la plantilla premium o carta. Lo configura el equipo de ActivoPOS.',
      },
      {
        q: '¿Por qué no veo la pestaña Tema Visual?',
        a: 'Porque tu negocio usa la plantilla Carta: su vitrina se configura toda en la pestaña «Carta».',
      },
    ],
    tip: 'Cambia el contenido cuando quieras; la plantilla es la forma, tus productos y tu marca son el fondo.',
  },

  /* ── Restaurante ──────────────────────────────────────── */
  // Lenguaje llano, como si se lo explicaras a alguien que nunca usó un sistema. Cada guía: pasos de una línea.
  restaurante: {
    title: MODULE_DISPLAY.restaurante,
    steps: [
      {
        title: 'Abrir una mesa',
        body:  '1. Entra a Salón y toca la mesa libre.\n2. Pon cuántas personas son.\n3. Toca Abrir cuenta.',
      },
      {
        title: 'Tomar el pedido',
        body:  '1. En la cuenta, toca Agregar ítem.\n2. Busca el plato y elige cantidad, tamaño y extras.\n3. Toca Agregar. Repite con cada plato.',
      },
      {
        title: 'Enviar a cocina',
        body:  '1. Cuando el cliente termine de pedir, toca Enviar a cocina.\n2. Cada plato llega solo a la pantalla que le toca.\nSi no puedes enviar, falta crear un punto de preparación.',
      },
      {
        title: 'Saber que un plato está listo',
        body:  '1. En el Salón, la mesa se pone verde y dice Listo.\n2. Abre la cuenta y lleva el plato.\n3. Toca Marcar servido.',
      },
      {
        title: 'Cobrar',
        body:  '1. Toca Pedir cuenta cuando la mesa termine.\n2. El cajero toca Cobrar y ve el total en dólares y bolívares.\n3. Elige cómo paga y confirma. Si dejan propina, se anota después del pago.',
      },
      {
        title: 'Dividir la cuenta',
        body:  '1. Toca Cobrar y luego Dividir.\n2. Elige partes iguales o reparte los platos entre las personas.\n3. Cobra cada parte.',
      },
      {
        title: 'Cancelar una mesa',
        body:  '1. Abre la cuenta y toca Cancelar mesa.\n2. Confirma: la mesa queda libre y no se cobra nada.\nSi ya mandaste pedidos a cocina, solo un administrador puede cancelarla y debe escribir el motivo.',
      },
      {
        title: 'Juntar y cambiar mesa',
        body:  '1. Para juntar dos mesas, abre una cuenta y toca Juntar cuentas.\n2. Para pasar la cuenta a otra mesa, toca Transferir mesa y elige la nueva.\nNo se puede si la cuenta ya tiene pagos.',
      },
      {
        title: 'Preparar la cocina',
        body:  `1. En Configuración → ${MODULE_DISPLAY.restaurante} → Puntos de preparación, crea Cocina, Barra o los que uses.\n2. En «¿A dónde va cada categoría?», elige el punto de cada categoría y marca «Hay que prepararlo».\n3. Marca quién cocina en cada punto.`,
      },
      {
        title: 'Crear mesoneros',
        body:  '1. Entra a Usuarios y toca Nuevo usuario.\n2. Pon su nombre y elige el rol Mesonero (o Cocina).\n3. Guárdalo y dale su correo y su clave.',
      },
    ],
    faqs: [
      {
        q: '¿Qué plan necesito?',
        a: `El plan Operación. Lo activa el administrador del sistema; luego tú lo enciendes en Configuración → Módulos. Ahora mismo Negocio Activo ${PLAN_LIMITS.negocio_activo.restaurante ? 'lo incluye' : 'no lo incluye'}.`,
      },
      { q: KDS_FAQ_PREGUNTA, a: kdsFaqRespuesta() },
      {
        q: '¿Por dónde empiezo?',
        a: 'En Salón, arriba, sale la guía «Para empezar a usar el salón» con 5 pasos. Se marcan solos cuando los haces. Cuando estén todos, la guía se esconde y la puedes ver otra vez con «Ver guía».',
      },
      {
        q: '¿El mesonero puede cobrar?',
        a: 'No. El mesonero abre mesas, agrega y envía pedidos, sirve y pide la cuenta. El cobro es del cajero o del administrador.',
      },
      {
        q: '¿Qué pasa si me equivoco con un plato que ya fue a cocina?',
        a: 'Solo un administrador lo anula. En la pantalla de cocina aparece tachado y el cocinero toca Visto.',
      },
      {
        q: '¿Se cobró mal una cuenta, qué hago?',
        a: 'Un administrador puede reabrirla. Si ya hay ventas pagadas, primero se anulan en Ventas (así se devuelve el inventario) y luego se reabre.',
      },
    ],
    tip: 'Si algo no te deja avanzar, la pantalla te dice qué falta y te lleva a donde se arregla.',
  },

  /* ── Cocina (KDS) ─────────────────────────────────────── */
  kds: {
    title: 'Pantalla de cocina',
    steps: [
      {
        title: 'Qué es cada columna',
        body:  'Nuevas: pedidos que acaban de llegar.\nEn preparación: los que ya empezaste.\nAtrasadas: se pasaron del tiempo.\nListas: ya salieron.',
      },
      {
        title: 'Qué significa cada color',
        body:  'Normal: va bien de tiempo.\nAmarillo: ya se está tardando.\nRojo: se pasó del tiempo, atiéndelo primero.\nGris: espera a que salga el curso anterior.\nTachado: el pedido se anuló; toca Visto.',
      },
      {
        title: 'Marcar un plato como listo',
        body:  '1. Toca Empezar cuando lo empieces a preparar.\n2. Toca Listo cuando salga.\n3. Si te equivocas, toca Deshacer (tienes unos segundos).',
      },
      {
        title: 'Activar el sonido',
        body:  '1. Toca el botón SONIDO arriba hasta que diga ON.\n2. Sonará un aviso cada vez que llegue un pedido nuevo.\nEl navegador pide un toque en la pantalla antes de dejar sonar.',
      },
    ],
    faqs: [
      {
        q: '¿Por qué no veo ningún pedido?',
        a: 'Puede que no haya pedidos todavía, o que tu usuario no tenga asignado este punto de preparación. Pídele al administrador que lo revise en Configuración.',
      },
      {
        q: '¿Qué hago si dice SIN CONEXIÓN?',
        a: 'Sigue trabajando: lo que marques se guarda y se envía solo cuando vuelva el internet.',
      },
      {
        q: '¿Puedo ver varios puntos a la vez?',
        a: 'Sí: toca el nombre de cada punto, o «Todas» para verlos juntos.',
      },
    ],
    tip: `Si se cae el internet, la pantalla avisa SIN CONEXIÓN y guarda hasta ${KDS_COLA_MAX} acciones para enviarlas cuando vuelva.`,
  },

  /* ── Servicio (el asistente) ───────────────────────────────── */
  servicio: {
    title: 'Servicio y asistente',
    steps: [
      {
        title: 'Qué es el asistente',
        body:  'Un asistente que, en el Modo mesero y en el Modo Caja, te recuerda con un aviso lo que toca en cada mesa: al abrir la cuenta (ya estuviste con el cliente) ofrecer algo de tomar y llevar agua y servilletas, las salsas al marchar, preguntar cómo está todo, ofrecer el postre, limpiar la mesa y despedir. También sale en el POS de siempre (tienda) y en Pedidos (pedidos web). El aviso entra arriba a la derecha con un borde naranja que brilla al llegar; sale uno a la vez y nunca tapa Cobrar, Marchar, Pedir la cuenta, el buscador ni el total. Si no lo tocas en unos 12 segundos se recoge en una pastilla naranja con la campana: tócala y vuelve a abrirse. Con el teclado abierto solo se ve la pastilla.',
      },
      {
        title: 'Encenderlo',
        body:  '1. Ve a Configuración › Servicio.\n2. Activa «Encender al asistente» (el botón dice su nombre: «Encender a …»).\n3. Toca la plantilla de tu negocio (comida, tienda o pedidos web) y ajusta los rituales.\n4. Toca «Guardar servicio».',
      },
      {
        title: 'Cambiarle el nombre y el tono',
        body:  `En Configuración › Servicio › Nombre y tono eliges entre tres versiones, con una tarjeta de muestra:\n${VERSIONES_ASISTENTE.map(id => `• ${DEFINICION_ASISTENTE[id].titulo}: ${DEFINICION_ASISTENTE[id].descripcion}`).join('\n')}\nLa primera es la de siempre.\nEn «Nombre propio» (opcional, hasta 20 caracteres) le pones otro nombre y mantiene el tono de la versión. El tono (tú o usted) cambia las tarjetas, «Combina con…», tus avisos del día, los consejos, «Mi turno» y los rituales que siguen igual que en la plantilla; lo que escribiste a mano no se toca. Toca «Guardar servicio».`,
      },
      {
        title: 'En la tienda (POS de siempre)',
        body:  'Con la plantilla de tienda, el asistente acompaña cada ticket: al abrir el ticket te recuerda preguntar para qué uso lo necesita y, al primer producto, confirmar modelo, talla o compatibilidad; si el cliente lleva algo que en tus ventas casi siempre va con otro producto, te sugiere ese accesorio («Ofrece un accesorio compatible») y lo agregas con un toque; al cobrar, explicar la garantía y los cuidados e invitarlo a volver. El accesorio sale de tus tickets reales y nunca está agotado.',
      },
      {
        title: 'En Pedidos (pedidos web)',
        body:  'Con la plantilla de pedidos web: cuando entra un pedido, «Confirma el pedido al cliente»; cuando pasa a Listo, «Avísale que está listo»; cuando sale (Despachado), «Pídele su opinión». Solo avisa de los pedidos que cambian mientras tienes Pedidos abierto (o que entraron hace menos de 30 min).',
      },
      {
        title: 'El asistente para ti (el dueño)',
        body:  'En tu Escritorio y en Tu Día, hasta 3 avisos del día sacados de tus datos: lo más vendido que se está acabando, opiniones de 1 o 2 estrellas, un ritual que los clientes dicen no notar, venta sugerida que casi no se cobra y cuentas abiertas hace más de 3 horas. Cada uno lleva a su pantalla y se descarta por hoy. De vez en cuando, un consejo para usar mejor ActivoPOS. Se apagan en Configuración › Servicio, en la sección de avisos para ti.',
      },
      {
        title: 'Responder una tarjeta',
        body:  'Hecho: lo marca en el checklist de la mesa con tu nombre y la hora.\nAhora no: la aparta.\nAgregar: si el asistente sugiere un producto (lo que combina, un postre o una bebida), lo suma a la cuenta con un toque.\nLa campana tachada la apaga solo para ti; se vuelve a encender en la barra de la tableta.',
      },
      {
        title: 'Combina con…',
        body:  'El asistente mira tus ventas de los últimos 60 días. Si la mesa pide algo que casi siempre va con otro producto (la hamburguesa con las papas), te lo recuerda: «Ofrece Papas» y por qué («el 70 % de quienes piden Hamburguesa también lleva Papas»). Distingue mañana, mediodía, tarde y noche. Se ajusta en Configuración › Servicio › Combina con…: mínimo de tickets juntos y confianza.',
      },
      {
        title: 'Cuánto vende lo sugerido',
        body:  'Reportes › Venta sugerida (solo el dueño): cuántas sugerencias salieron, cuántas se agregaron, lo cobrado por ellas en $ y Bs, lo que más se acepta y los pares que el asistente ve hoy.',
      },
      {
        title: 'El checklist de la mesa',
        body:  'En la cuenta abierta, «Servicio» muestra cuántos rituales van y cuáles tocan ahora. Toca uno pendiente para marcarlo hecho.',
      },
    ],
    faqs: [
      {
        q: '¿Cuándo sale cada tarjeta?',
        a: 'Al abrir la mesa, al tomar el primer pedido, cuando la mesa pide algo que combina con otro producto, al marchar, a los minutos que elijas después de marchar, cuando hay plato fuerte sin postre o bebida, al pedir la cuenta, cuando se cobra y si una mesa lleva rato sin movimiento. En el POS de tienda: al primer producto, cuando lleva algo que combina y al cobrar. En Pedidos: pedido nuevo, listo y despachado.',
      },
      {
        q: '¿Los avisos del dueño los ve el cajero?',
        a: 'No. Los avisos del día y los consejos solo los ve el administrador. Un aviso sale únicamente cuando tus datos lo justifican; sin motivo, no hay aviso.',
      },
      {
        q: '¿Puede sugerir algo que no tengo?',
        a: 'No. Solo sugiere productos reales de tu menú, disponibles y con existencia, empezando por los que más vendes. Lo agotado nunca sale.',
      },
      {
        q: '¿De dónde salen los pares de «Combina con…»?',
        a: 'De tus tickets cobrados: dos productos que salen juntos más de lo normal (no solo lo que más se vende). Sin ventas suficientes no sugiere nada; nunca inventa un par.',
      },
      {
        q: '¿Qué cuenta como «generado» en Venta sugerida?',
        a: 'Una unidad por cada sugerencia que se agregó con un toque, a su precio cobrado, solo cuando la cuenta ya se cobró y la línea no se devolvió.',
      },
      {
        q: '¿No será demasiado?',
        a: 'Hay un máximo de tarjetas por cuenta (lo eliges en Configuración › Servicio) y la misma tarjeta espera un rato antes de volver a salir en otra mesa. Si una tarjeta no se toca, se aparta sola al minuto.',
      },
      {
        q: '¿Cómo digo qué categoría es postre o bebida?',
        a: 'En Configuración › Servicio, «Qué es cada categoría». Se deduce del nombre y puedes corregirlo.',
      },
    ],
    tip: 'Los rituales marcados quedan guardados con quién y a qué hora: es la base para reconocer el buen servicio del equipo («Mi turno»).',
  },
  /* ── Mi turno y estímulo al equipo (servicio F4) ───────── */
  'mi-turno': {
    title: 'Mi turno y estímulo al equipo',
    steps: [
      {
        title: 'Abre «Mi turno»',
        body:  'En la barra del Modo mesero o del Modo Caja, toca «Mi turno». Ves solo tus números, de hoy o de esta semana: nadie más los ve, salvo el dueño.',
      },
      {
        title: 'Qué mide',
        body:  'Dos bloques. «Verificado» (lo único que cuenta para el ranking y los reconocimientos): la opinión privada de tus mesas, los rituales que tus clientes confirmaron al opinar, las sugerencias del asistente cuyo producto está en la venta cobrada (y lo cobrado en $ y Bs), las mesas con postre vendido, tu ticket promedio y tus mesas perfectas. «Marcado por ti»: lo que marcaste «Hecho» en el checklist; es tu lista personal, te ayuda a recordar y no suma.',
      },
      {
        title: 'Reconocimientos de la semana',
        body:  'Cada semana (lunes a domingo) salen solos: «Mejor servicio» (mejor opinión privada, con un mínimo de opiniones), «Más postres vendidos» (mesas con postre en la venta cobrada) y «Mesa perfecta» (opinión de 4 o más y algo verificado: un ritual que el cliente confirmó o una sugerencia cobrada, sin ningún «no» del cliente). Salen solo de lo verificado, nunca de lo marcado. El equipo ve el nombre de quien lo ganó, no sus números.',
      },
      {
        title: 'Para el dueño',
        body:  'Reportes › Desempeño del servicio: cada persona por semana, sus reconocimientos y «Exportar CSV» para el incentivo del personal. El lunes llega un resumen a Notificaciones. Se ajusta en Configuración › Servicio › Estímulo al equipo.',
      },
    ],
    faqs: [
      {
        q: '¿Cuenta lo que el cliente escribe en Google?',
        a: 'No. Nada de «Mi turno» ni de los reconocimientos usa reseñas de Google ni pide al cliente nombrar a quien lo atendió (Google lo prohíbe). Todo sale de datos internos: la opinión privada y las confirmaciones del cliente, la venta sugerida cobrada y las ventas.',
      },
      {
        q: '¿Un compañero ve mis números?',
        a: 'No. «Mi turno» solo muestra los tuyos. De los demás solo ves el nombre en un reconocimiento, si el dueño los muestra al equipo.',
      },
      {
        q: '¿Qué es «Ahora no» en los rituales?',
        a: 'Las tarjetas que apartaste para después. No restan nada: el porcentaje de «Marcado por ti» dice cuántos de los rituales que el asistente te recordó marcaste hechos. Es informativo: lo que suma es lo que tu cliente confirma al opinar. Si el dueño eligió la versión formal, «Mi turno» te trata de usted.',
      },
      {
        q: '¿Por qué marcar «Hecho» no suma?',
        a: 'Porque cualquiera puede marcarlo y no hay forma de comprobarlo. Cuando el cliente opina con el QR del ticket, se le hacen una o dos preguntas de sí o no sobre lo que marcaste (por ejemplo «¿Te ofrecieron postre o café?»); si dice que sí, ese ritual queda verificado. Las preguntas son opcionales, no nombran a nadie y no cambian la invitación a Google.',
      },
      {
        q: '¿Cómo se calcula el ticket promedio?',
        a: 'Lo cobrado de las cuentas que abriste (menos devoluciones aprobadas) entre la cantidad de esas cuentas, en $ y Bs.',
      },
    ],
    tip: 'Los reconocimientos son para celebrar, no para comparar: «Mi turno» nunca muestra un ranking.',
  },
  /* ── Opinión del cliente ───────────────────────────────── */
  opinion: {
    title: 'Opinión del cliente',
    steps: [
      {
        title: 'Actívala',
        body:  'Configuración › Opinión del cliente › Recibir opiniones. Si quieres, enciende también «QR de opinión en el ticket» y pega el enlace de Google para reseñar.',
      },
      {
        title: 'El cliente opina con un toque',
        body:  'Escanea el QR del ticket (o del comprobante en imagen) o, tras cobrar, toca «Pásale la tableta» (el cajero y el mesero lo ven solo en las cuentas que atendieron o cobraron, hasta 15 minutos después del cobro). Elige una cara, marca qué estuvo mejor (atención, rapidez, sabor, limpieza, precio) y, si quiere, deja un comentario. No necesita cuenta.',
      },
      {
        title: 'Una o dos preguntas sobre su mesa (opcionales)',
        body:  'Con el QR del ticket, si en esa mesa se marcó «Hecho» algún ritual que el cliente puede notar, se le pregunta sí o no (por ejemplo «¿Te ofrecieron postre o café?», «¿Pasaron a preguntarte cómo estaba todo?»). Máximo dos, se pueden saltar y no nombran a nadie; Google se ofrece igual a todos. Un «sí» vuelve verificado ese ritual en «Mi turno» y en Desempeño del servicio. En «Pásale la tableta» no se pregunta: el dispositivo es del local.',
      },
      {
        title: 'Pásale la tableta',
        body:  'En el Modo Caja aparece en la pantalla de venta registrada. En el Modo mesero sale un aviso cuando la caja cobra tu cuenta. La pantalla vuelve sola al enviar o tras 60 segundos sin tocarla.',
      },
      {
        title: 'Lee las opiniones',
        body:  'Reportes › Opiniones: promedio, tendencia por día, lo que más destacan y cada comentario, con filtros por día, turno y quién atendió. Solo el administrador lo ve.',
      },
      {
        title: 'Reacciona el mismo día',
        body:  'Una opinión de 1 o 2 te llega a Notificaciones (la campana) con la mesa, para que puedas llamar o corregir hoy.',
      },
    ],
    faqs: [
      {
        q: '¿Por qué el botón de Google le sale a todos, aunque califiquen mal?',
        a: 'Es la regla de Google: está prohibido pedir reseñas solo a los clientes contentos. Por eso el enlace se muestra a todos, con cualquier nota, junto a la opinión privada. Hacerlo distinto puede hacer que Google borre tus reseñas.',
      },
      {
        q: '¿Puedo dar un descuento o premio por dejar reseña en Google?',
        a: 'No. Google prohíbe dar algo a cambio de una reseña. Tampoco se pide nombrar al mesero ni se ponen cuotas de reseñas al equipo. El desempeño del equipo se mide con la opinión privada, no con Google.',
      },
      {
        q: '¿Cuánto tiempo sirve el QR del ticket?',
        a: '7 días desde la compra, y una sola vez: si el cliente ya opinó, el enlace se lo dice.',
      },
      {
        q: '¿El cliente ve quién lo atendió?',
        a: 'No. La mesa y quién atendió se guardan solos desde la venta y solo los ves tú en Reportes › Opiniones.',
      },
    ],
    tip: 'Si alguien califica con 1 o 2, llámalo hoy: una respuesta rápida suele convertir una mala experiencia en un cliente fiel.',
  },

  /* ── Puente Kredix ────────────────────────────────────── */
  // Solo para negocios con el puente encendido (Business.kredix_enabled). Lo que NO sincroniza sale de la tabla del contrato
  // (claude/CONTRATO_Puente_Kredix_ActivoPOS.md): cambiar ese contrato obliga a cambiar esta ayuda.
  kredix: {
    title: 'Crédito Kredix y seriales',
    steps: [
      {
        title: 'Qué hace cada sistema',
        body:  'Kredix lleva el crédito (cuotas, abonos, mora), los seriales y la identidad del cliente de crédito. ActivoPOS lleva el inventario y la caja. Una venta a Crédito Kredix queda PAGADA aquí: descuenta stock y cuenta como ingreso del día; la cobranza de las cuotas es solo en Kredix.',
      },
      {
        title: 'Vender a Crédito Kredix',
        body:  'En el cobro elige «Crédito Kredix» (o úsalo en pago mixto junto a la inicial en efectivo, Zelle, Pago Móvil…). Busca al cliente en Kredix por nombre, cédula o teléfono y vincúlalo; verás su saldo y si está en mora. Elige la frecuencia y el plazo: solo se ofrecen los meses que Kredix permite para ese monto (sugiere el máximo), y si Kredix exige inicial para ese monto, cobra una parte aquí con otro método (pago mixto). La parte a Crédito Kredix no entra al efectivo esperado de la caja ni a tus cuentas por cobrar. Crédito Kredix se cobra desde el POS (no desde Pedidos ni desde la mesa). Con el puente encendido, un producto con serial no se vende con el crédito propio de ActivoPOS: «Este producto se financia con Crédito Kredix».',
      },
      {
        title: 'Financiar con plan (cuotas con fecha y mora)',
        body:  'Debajo de frecuencia y plazo está «Financiar con plan». Viene apagado: así es el crédito simple, el de los clientes de la casa, que pagan cuando pueden sin cuotas fijas. Enciéndelo cuando la venta deba tener cuotas con fecha y mora (clientes nuevos o montos grandes): eliges el número de cuotas (hasta el máximo que permite Kredix, 36) y el % de mora, que viene precargado con el sugerido de Configuración › Integraciones › Kredix y lo puedes cambiar en cada venta. La vista previa muestra cada cuota en $ y Bs con su fecha (desde hoy, cada 7, 15 o 30 días según la frecuencia); la suma es exactamente lo financiado. Kredix confirma las cuotas al recibir la venta y el recibo dice «Financiado por Kredix · N cuotas» con sus fechas. Ojo: en Kredix una compra simple no se convierte en plan después; decide en el cobro. El plan solo existe con Crédito Kredix, nunca en una venta de contado.',
      },
      {
        title: 'Cliente nuevo en Kredix',
        body:  'Si no aparece, toca «Crear en Kredix» con el nombre y la cédula o el teléfono. Si Kredix ya tiene clientes parecidos te los muestra: elige el correcto o toca «Es otra persona». La cédula decide quién es quién; el mismo teléfono solo sugiere.',
      },
      {
        title: 'Casilla «Lleva serial (garantía)» por línea (Garmin)',
        body:  'En el cobro (POS, Pedidos y mesa) cada línea tiene la casilla «Lleva serial (garantía)». Nace tildada si el producto lleva serial; destíldala cuando no aplica (por ejemplo, un Garmin usado) o tíldala en cualquier otra línea. Tildada pide el cliente de Kredix, cantidad en unidades enteras y un serial por unidad (escáner de cámara o pistola); el serial es opcional: vacío se carga después en Kredix. Tildarla en un producto lo marca para la próxima venta; destildarla no lo desmarca (eso se hace en el producto). El valor por defecto se pone en «Nuevo producto» o en el editor (se guarda con el formulario) o, por marca, en Productos › «Marcar que llevan serial». Un Garmin destildado igual se registra en Kredix si eliges el cliente.',
      },
      {
        title: 'Si Kredix no responde',
        body:  'La venta se cierra igual. El recibo dice «Se enviará a Kredix» y el envío queda en Configuración › Integraciones › Kredix. Se reintenta solo (1, 5, 15 y 60 minutos, luego cada 6 horas) sin duplicar la venta. Sin conexión puedes cobrar con un cliente del ticket que tenga cédula o teléfono: al reconectar se registra en Kredix.',
      },
      {
        title: 'Envío con error o rechazado',
        body:  '«Error» se reintenta solo; si quieres, toca «Reintentar». «Rechazado» necesita a una persona: casi siempre es un cliente con parecidos en Kredix; vincúlalo al cliente correcto y toca «Reintentar». «Ver en Kredix» abre la ficha allá. El Escritorio te avisa si hay envíos con error o rechazados.',
      },
      {
        title: 'Devoluciones y anulaciones',
        body:  'Se hacen aquí como siempre: el stock vuelve. La parte a crédito se reembolsa con el método «Crédito Kredix» (no es efectivo, no mueve la caja). Kredix lo recibe como pendiente y un administrador de Kredix lo aplica allá.',
      },
    ],
    faqs: [
      { q: '¿Qué NO se sincroniza?', a: 'Nombre, teléfono o cédula cambiados en ActivoPOS no llegan a Kredix: corrígelos en Kredix (manda) y ActivoPOS los toma en la próxima búsqueda. Abonos, renegociaciones y mora viven solo en Kredix. Un serial cargado o corregido en Kredix no vuelve aquí (ActivoPOS no guarda seriales). Una venta registrada directo en Kredix NO descuenta el stock de ActivoPOS: ajústalo aquí con la lista «Ventas solo en Kredix».' },
      { q: '¿Qué SÍ llega a Kredix?', a: 'Las ventas a Crédito Kredix, las ventas de contado con alguna línea tildada «Lleva serial» o de un producto que lo lleva (POS, Pedidos y mesa), y las devoluciones y anulaciones de esas ventas (como pendientes de aplicar). Un cliente fusionado en Kredix se actualiza solo aquí al consultarlo.' },
      { q: '¿Por qué no veo «Crédito Kredix» en el cobro?', a: 'Lo ve el administrador. Un cajero solo si el administrador enciende «Cajeros pueden vender a Crédito Kredix» en Configuración › Integraciones › Kredix.' },
      { q: '¿Cuándo uso «Financiar con plan» y cuándo no?', a: 'Úsalo cuando quieras cuotas con fecha fija y mora si se atrasa (cliente nuevo, monto grande). No lo uses con los clientes de la casa que te pagan cuando pueden: para ellos el crédito simple (interruptor apagado) es lo correcto. Se decide venta por venta y no se cambia después en Kredix.' },
      { q: '¿La inicial cuenta dos veces?', a: 'No. La inicial cobrada aquí entra a tu caja y en Kredix queda como «Cobrado en ActivoPOS» (informativo), fuera de su cobrado del día y de su conciliación.' },
    ],
    tip: 'Desde el puente, todo lo que está en tu inventario se vende por ActivoPOS: así el stock y la garantía quedan bien en los dos sistemas.',
  },

} satisfies Record<string, HelpContent>

export type HelpModule = keyof typeof helpContent
