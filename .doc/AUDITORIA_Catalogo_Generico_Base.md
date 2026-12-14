# AUDITORÍA — Catálogo estándar (`generic`): línea base antes del rediseño 360
Fecha: 2026-12-14 · CLI-C (solo reporta; no se corrigió nada) · Código auditado: `origin/main` @ `d6e074a`
Rama: `audit/catalogo-generico-base` · Script del detector: `scripts/audit-catalogo-publico.mjs` (sin versionar, ver «Entrega»)

## 0. Alcance real y límites (leer primero)
- **Muestra: 3 negocios demo, no 8.** No tengo acceso a la BD de producción. La BD local tiene 14 negocios `generic`, de los cuales solo 3 tienen productos
  (`multi-demo` 56 productos/14 categorías, `boutique-demo` 50/4, `demo-tienda` 6/3; todos con foto). Faltan los casos «pocas fotos» y «sin fotos».
  Los mismos 3 slugs existen en producción (HTTP 200) y se usaron para Lighthouse. **Carlos: pásame la salida de esta consulta (solo lectura, VPS) y completo los 8 negocios reales:**
  ```sql
  SELECT b.id, b.catalog_slug,
         COUNT(p.id) productos,
         SUM(p.images IS NOT NULL AND p.images NOT IN ('[]','','null')) con_foto,
         COUNT(DISTINCT p.category_id) categorias
  FROM businesses b LEFT JOIN products p ON p.business_id=b.id AND p.active=1 AND p.show_in_catalog=1
  WHERE b.catalog_template='generic' AND b.catalog_active=1
  GROUP BY b.id ORDER BY productos DESC;
  ```
- Capturas y detector: servidor `next dev` del código de `main` contra la BD local (solo GET; el único «pedido» fue abrir el formulario, nunca se envió).
  Lighthouse: producción (`activopos.com/catalogo/<slug>`), solo GET, móvil, simulado Slow 4G.
- El build local de verificación **no compiló** (`src/lib/evento.ts:124 salida_nombre`): el cliente Prisma del `node_modules` compartido está desactualizado respecto al schema de `main`. Es de entorno, no se tocó (regenerarlo afecta a otro worktree). Por eso LCP/CLS salen de producción.
- Los hallazgos de seguridad H1–H3 los confirmé leyendo el código (`order/route.ts:33, 365-380, 427-433`); **no se ejecutaron** (no se escribe en producción).

## 1. Tabla por negocio y pantalla (390 px; 1280 px entre paréntesis si difiere)
Leyenda: tact<44 = elementos interactivos < 44 px · txt<12 = nodos de texto < 12 px · in<16 = inputs < 16 px.
Sin scroll horizontal, sin imágenes rotas, sin huecos > 120 px, **0 USD sin Bs** en ninguna pantalla de las 3 demos (a 390, 360 y 1280).

| Negocio | Pantalla | tact<44 | txt<12 | in<16 | enlaces / botones / inputs |
|---|---|---|---|---|---|
| multi-demo | portada | 82 (83) | 253 | 0 | 66 / 89 / 0 |
| multi-demo | listado | 47 (50) | 96 (81) | 2 | 30 / 40 / 1+1 select |
| multi-demo | ficha | 15 | 1 | 0 | 18 / 6 / 0 |
| multi-demo | carrito | 47 (50) | 98 (83) | 2 | 30 / 44 / 1+1 |
| multi-demo | pedido (paso 1) | 51 (54) | 102 (87) | 6 | 30 / 46 / 5+1 |
| multi-demo | legales | 1 | 0 | 0 | 3 / 0 / 0 |
| boutique-demo | portada | 65 (67) | 209 | 0 | 60 / 63 / 0 |
| boutique-demo | listado | 37 (40) | 86 (81) | 2 | 30 / 30 / 1+1 |
| boutique-demo | ficha (con tallas) | 19 | 1 | 0 | 19 / 10 / 0 |
| boutique-demo | carrito | 37 (40) | 88 (83) | 2 | 30 / 34 / 1+1 |
| boutique-demo | pedido (paso 1) | 41 (44) | 92 (87) | 6 | 30 / 36 / 5+1 |
| boutique-demo | legales | 1 | 0 | 0 | 3 / 0 / 0 |
| demo-tienda | portada | 16 (18) | 30 | 0 | 12 / 17 / 0 |
| demo-tienda | listado | 18 (21) | 28 (24) | 2 | 12 / 15 / 1+1 |
| demo-tienda | ficha | 11 | 1 | 0 | 12 / 6 / 0 |
| demo-tienda | carrito | 18 (21) | 30 (26) | 2 | 12 / 19 / 1+1 |
| demo-tienda | pedido (paso 1) | 22 (25) | 34 (30) | 6 | 12 / 21 / 5+1 |
| demo-tienda | legales | 1 | 0 | 0 | 3 / 0 / 0 |

360 px es prácticamente idéntico a 390 (diferencia de 1 elemento en `multi-demo` portada). El script no detecta overflow ni nada nuevo a 360.
Nota: en carrito/pedido el conteo incluye la página que queda detrás del drawer (todo lo visible), no solo el modal.
Falso positivo del detector: `fmtBs` marcó «Bs.» suelto (el número va en otro nodo); los valores reales se ven en `es-VE` correcto («Bs. 23.483,08»).

## 2. Top 10 problemas visuales (capturas en `.doc/capturas/generico-base/<slug>/<ancho>/`, local, no versionadas)
1. **Botón «+» de cada tarjeta mide 34 px** (`.addBtnCircle`, `catalogo.module.css:1429`): 50 de los 65 táctiles chicos de `boutique-demo` portada. Es la acción principal del catálogo. → `boutique-demo/390/portada.png`
2. **El precio en Bs de cada tarjeta, la categoría, el badge de stock y las «estrellas» están por debajo de 12 px** (`.priceBs`, `.productCategory`, `.badgeStock`, `.productStarsLabel`; 50 nodos cada uno en `boutique-demo`). El Bs es regla sellada y sale casi ilegible. → `boutique-demo/390/portada.png`
3. **Inputs a 14 px** (buscador, selector de orden y los 4 campos del checkout): iOS hace zoom al enfocar. Hay 6 por pantalla de pedido. → `multi-demo/390/pedido.png`
4. **Chips de talla 35×35** (`.variantChip`), botón compartir 36×36, «Volver al catálogo» y «Ver todos →» de 21 px de alto, enlaces del pie de 18–23 px. → `boutique-demo/390/ficha.png`
5. **Ficha: jerarquía de precio invertida.** `$12.00` enorme y `Bs. 11.271,88` en gris pequeño; la regla sellada pide ambos juntos con el mismo peso. → `boutique-demo/390/ficha.png`
6. **Carrito en inglés mezclado:** subtítulo «Shopping Bag» bajo «Mi Pedido» (`CartDrawer.tsx`). → `boutique-demo/390/carrito.png`
7. **Checkout superpone un modal sobre el drawer del carrito**, con el drawer visible detrás (doble capa, 3 pasos). En 390 el modal queda con márgenes de 16 px y el drawer asoma por los lados. → `multi-demo/390/pedido.png`
8. **Portada 1280: sin aprovechamiento de escritorio.** Hero de 320 px, bloque «Explorar categorías» con 4 círculos pequeños centrados en una tarjeta de 1250 px de ancho (vacío a ambos lados) y estantes de scroll horizontal en lugar de grilla. → `boutique-demo/1280/portada.png`
9. **Portada sin foto (`demo-tienda`):** el hero es un degradado azul plano con título y descripción; el estado «sin portada» no está diseñado. → `demo-tienda/390/portada.png`
10. **Pie de página en la ficha:** dos bloques de datos del negocio + barra de cierre con 4 enlaces de 18–31 px de alto, y el crédito de plataforma al final; ocupa ~1 pantalla completa a 390. → `boutique-demo/390/ficha.png`

## 3. Inventario de funciones (contrato del rediseño)
Conteo de elementos visibles e interactivos (enlaces / botones / campos) por pantalla, **negocio con 6 productos (`demo-tienda`)**; con N productos, cada tarjeta suma 1 enlace «Ver detalle» + 1 botón «Agregar/Ver opciones». A 1280 el único cambio es el campo «Buscar en el catálogo» en barra (en 390 es el botón «Buscar productos»).

| Pantalla | Enlaces | Botones | Campos | Funciones |
|---|---|---|---|---|
| Portada (390) | 12 | 17 | 0 | Logo→inicio; Información del negocio; Carrito (con contador); menú «Ver todas las categorías»; Buscar productos; «Ver todos →» por estante; chips/círculos de categoría (con conteo); por tarjeta: Ver detalle + Agregar al carrito (o «Ver opciones» si tiene variantes); pie: Inicio, Catálogo, Privacidad, Términos, Desarrollado por ActivoPOS.com |
| Portada (1280) | 14 | 16 | 0 | Igual + enlaces «Inicio» y «Catálogo» en nav de cabecera |
| Listado (390) | 12 | 15 | 1 + 1 select | Buscar (input), «Filtros», «Ordenar» (select: Recomendados, Precio menor a mayor, …), chips «Todos N / categoría N», tarjetas con Ver detalle + Agregar |
| Ficha (390 y 1280) | 12 | 6 | 0 | Volver al catálogo; migas de categoría; Compartir; badge de categoría; Reducir/Aumentar cantidad; **Agregar al carrito; Comprar ahora**; «¿Dudas? Escríbenos por WhatsApp» (productos con variantes: chips de talla); «Ver todos →» de relacionados + 2–4 tarjetas relacionadas; pie |
| Carrito (drawer) | — | +4 por línea | — | Cerrar carrito; Reducir/Aumentar por línea; quitar; subtotal USD + «Equivalente Bs.»; **Finalizar por WhatsApp** |
| Pedido (checkout, 3 pasos) | — | Cancelar, Continuar, Atrás, Enviar | 5 + selects | Paso 1 Contacto: Nombre*, WhatsApp*, Cédula (opcional), Referencia/Sector (opcional), aviso «No soy yo» si hay memoria; Paso 2 Entrega: Retiro/Delivery, sucursal, dirección, GPS, método de envío, dirección guardada; Paso 3 Pago: método de pago, resumen y envío (`POST /api/catalog/<slug>/order` + apertura de WhatsApp); confeti de confirmación |
| Legales | 3 | 0 | 0 | Volver al negocio, enlace cruzado Privacidad/Términos, crédito de plataforma |

Detalle de nombres de botones (390/1280) y por negocio: `.doc/capturas/generico-base/hallazgos.json` → `inventario.lista` (local).
Funciones sin pantalla propia pero parte del contrato: panel «Información del negocio» (horario, dirección, teléfono, Instagram, WhatsApp), botón flotante de WhatsApp, volver arriba, modal de detalle rápido (variantes + cantidad + CTA, ~310 líneas en `CatalogoGrid.tsx:1203-1511`), guía de tallas (`SizeGuideModal`), búsqueda por código de barras/pistola, sincronización de estado en URL (categoría/subcategoría/orden/búsqueda), memoria de datos del cliente en `localStorage`.
Los pasos 2 y 3 del checkout y los botones de la fila «Pedido» salen de la lectura de `CartDrawer.tsx` (473-926), no de captura: el detector solo llegó al paso 1.
**Contrato:** el rediseño debe conservar estas funciones y que cada pantalla mantenga como mínimo los mismos enlaces/botones/campos (o declarar explícitamente cuál se elimina).

## 4. Rendimiento (Lighthouse móvil, simulado Slow 4G, producción, 1 corrida por negocio)
| Negocio | Perf | LCP | FCP | CLS | TBT | Peso total | JS | Imágenes |
|---|---|---|---|---|---|---|---|---|
| multi-demo | 48 | **7.2 s** | 2.4 s | 0 | 930 ms | 2 199 KB | 221 KB | 41 / 1 838 KB (máx 107 KB) |
| boutique-demo | 57 | **9.9 s** | 2.7 s | 0 | 370 ms | 2 757 KB | 221 KB | 39 / 2 397 KB (máx 201 KB) |
| demo-tienda | 78 | **5.0 s** | 1.8 s | 0 | 170 ms | 675 KB | 221 KB | 7 / 323 KB (máx 136 KB) |

- **Meta del plan: LCP ≤ 2.5 s, CLS ≤ 0.05.** CLS ya cumple (0); **LCP incumple en los tres (2–4× la meta)** y crece con el nº de productos (se cargan 39–41 imágenes en portada).
- Causas visibles en el código: **cero `next/image`** en el directorio y 12 `<img>` sin `width/height/sizes/srcset` (`CatalogoGrid.tsx:702, 962, 1014, 1224, 1279, 1535`, `ProductoDetalle.tsx:150, 189, 221, 442`, `CartDrawer.tsx:394`, `CatalogFooter.tsx:52`); `CatalogoGrid` es un solo componente cliente de 1 645 líneas, así que hero, sidebar y panel de info también hidratan.
- JS inicial 221 KB de transferencia (igual en los tres; no medido por ruta separada). Una sola corrida: la varianza de Lighthouse es ±10 %.

## 5. Seguridad — `POST /api/catalog/[slug]/order` (+ `cart-check`, `saved-address`, `shipping-methods`)
**P0: ninguno.** No se creó `fix/p0-catalogo`. Base sólida: `business_id` sale del slug, el body no trae precio/total/descuento/envío, productos y variantes con alcance de tenant, `FOR UPDATE`, rate limit por IP/cédula/teléfono, Zod con límites, sin GET público de pedidos.

| # | Sev | Ubicación | Hallazgo |
|---|---|---|---|
| H1 | **P1** | `order/route.ts:427-433, 375` | **Sobreventa por líneas repetidas.** Cada línea se valida sola contra el stock; 10 líneas `{product_id:A, qty:5}` con stock 5 pasan y la reserva descuenta 50. Fix: sumar `qty` por producto (y por producto+variante) antes de validar. *(confirmado leyendo el código; no ejecutado)* |
| H2 | **P1** | `route.ts:367-380, 402, 428` | **`variant_id` inactivo/inexistente se acepta**: `findFirst` devuelve null sin error, se cobra el precio base y el chequeo de stock del padre se salta (`variant_id !== null` → `continue`). Un id inexistente puede dar 500 por FK. Fix: 422 si viene `variant_id` y no hay variante; 422 si el producto tiene variantes activas y no se manda. |
| H3 | **P1** | `route.ts:33, 401` | **`qty` fraccionaria** (`z.number().positive()` sin `int`): `qty:0.0001` en producto por unidad da subtotal $0.00; el total puede ser $0.00. Fix: entero para `sale_mode=unit`, máx. 3 decimales para peso, rechazar `totalUsd <= 0`. |
| H4 | **P1** | `route.ts:160-161, 354, 536-537`; `rate-limit.ts:30-43` | **Spam / acaparamiento de stock** rotando teléfono y cédula: el único tope real es por IP (10/15 min, en memoria). Cada pedido reserva stock y crea un `Client`. Fix: limiter persistente, tope por slug, captcha, TTL de reservas `received`. |
| H5 | P2 | `rate-limit.ts:134-137` | `getClientIp` depende de la infraestructura (`cf-connecting-ip`/`x-real-ip`): spoofeable si el puerto de origen es alcanzable sin Nginx; sin headers todos comparten `127.0.0.1` (un cubo global). Limiters en memoria se reinician con `pm2 restart`. Pendiente de verificar en el VPS (`CONTRATO_API_CHECKOUT_ENVIO.md:137`). |
| H6 | P2 | `route.ts:354-356` | El 429 «pedidos pendientes» es un oráculo de cédula/teléfono y permite bloquear a una víctima creándole 3 pedidos. |
| H7 | P2 | `route.ts:270-276` vs `cart-check:40` | `order` no filtra `available_in_pos` ni `availability = discontinued`; `cart-check` sí (parcialmente). |
| H8 | P2 | `lib/pricing.ts:100` | Producto con precio nulo/0 se pide gratis (solo se bloquea `on_request`). |
| H9 | P2 | `route.ts:204-207, 468` | `payment_method` de texto libre (≤60) si no coincide con un método activo; viaja a `notes` y al mensaje de WhatsApp. |
| H10 | P2 | `route.ts:575-585` | La reserva de ítems con variante no descuenta `product_variants.stock`: varios pedidos abiertos reservan la misma talla. Confirmar si el cobro la descuenta. |
| H11 | P2 | `route.ts:182` | `parsed.error.flatten()` devuelve la estructura del schema y está en desuso en Zod v4 (regla del proyecto: `.issues`). |
| H12 | P2 | `route.ts:344` | `FOR UPDATE` sobre hasta 50 productos: contención con el POS; verificar que el POS toma el mismo lock. |
| H13–14 | P2 | `route.ts:69, 590, 665-672` | Atribución `pulso` falseable (riesgo aceptado en `CONTRATO_PULSO.md`); `order_id`/ticket secuenciales en la respuesta (informativo; no hay GET público). |

Los endpoints auxiliares no tienen hallazgos propios aparte de H5. Sin hallazgo en: validación de tipos Zod, IDOR entre tenants, enumeración de pedidos, inyección/XSS en notas-dirección-teléfono, fuga de datos en errores.
Relacionado (código): el catálogo clásico **no llama a `cart-check`** (premium sí, `catalogo-premium/[slug]/CartDrawer.tsx:134`), así que el cliente no ve precio/stock vigente antes de enviar.

## 6. Salud del código y propuesta de partición (no ejecutada)
| Archivo | Líneas | Problema |
|---|---|---|
| `CatalogoGrid.tsx` | 1 645 | Un solo `'use client'`: 30+ `useState`, fetch de búsqueda, filtros, scroll-spy, modal de producto (~310 líneas), header, sidebar, hero, estantes, panel de info y FAB de WhatsApp en un componente de ~1 490 líneas |
| `CartDrawer.tsx` | 960 | 30+ `useState`, 4 `fetch`, geolocalización, validación, submit + WhatsApp, 3 pasos y confeti en un archivo |
| `ProductoDetalle.tsx` | 465 | Acotado; el selector de variantes (95-135, 259-335) duplica el del modal de `CatalogoGrid` (509-556, 1326-1417) |

- **Tipos:** `any` 0, `@ts-ignore` 0, `eslint-disable` 0 en el clásico (limpio). Único menor: `selP!` en `CatalogoGrid.tsx:537`.
- **Duplicados con premium/carta:** `SizeGuideModal.tsx` **idéntico** al de premium (0 líneas de diff); `CartDrawer` ~85–90 % igual (131 líneas de diff vs 1 053); `CatalogFooter`, `CartContext`, `catalogUtils` (`fmtUsd`, `fmtBs`, `capitalize`, `isValidVePhone`) repetidos; `CartaCarrito.tsx` reimplementa `POST /order` + checkout-memory (tres copias del flujo). **Acoplamiento:** `CatalogoGrid.tsx:6` importa `ImgWithFallback` desde `catalogo-premium/`. `catalogo.module.css` (3 464 líneas) y el de premium (5 518) son dos forks.
- **Tokens:** `catalogo.module.css`: 15 hex, 35 `rgba(` crudos, 23 `font-size` en px (solo 5 coinciden con un token), 24 `!important`; define un token dentro del módulo (`:24 --color-surface-2: #F1F5F9`). Hex en TSX: `CartDrawer.tsx:47` (confeti, 8) y `CatalogoGrid.tsx:1569, 1581` (`#25D366`, `#E1306C`). Inline `style={{` : 4 (solo custom properties; 2 con hex).
- **Texto < 12 px en CSS:** `catalogo.module.css` :259, 339, 1041, 1178 (9 px), 1195, 1378, 1405, 2443, 3405; `productoDetalle.module.css:328`. **Táctiles < 44 px:** `.infoPanelClose:194` 32, `.searchExpandedInput:469` 36, `.loadMoreBtn:1021` 40, `.addBtnCircle:1429` 34, `.footerSocialBtn:2924` 36, `.checkoutSelect:2295` 42.
- **Analytics:** el clásico no emite eventos (`track` de `@/lib/pulso-client` solo en premium).

**Árbol objetivo** (cada archivo < 330 líneas): `CatalogoGrid.tsx` (~250, orquestador) · `catalog-types.ts` · `variants.ts` + `VariantSelector.tsx` (compartidos con `ProductoDetalle`) · `hooks/` (`useCatalogFilters`, `useCatalogSearch`, `useScrollSpy`, `useProductModal`) · `sections/` (`CatalogHeader`, `CategorySidebar`, `HeroBanner`, `CategoryCircles`, `ProductShelves`, `ProductCardItem`, `ProductModal`, `BusinessInfoPanel`, `WhatsAppFab`) · `cart/` (`CartDrawer`, `CheckoutModal`, `CheckoutStep1/2/3`, `useCheckoutForm`, `useCheckoutData`, `submitOrder`, `Celebration`). CSS: un módulo por sección.
**Orden por riesgo creciente, con el test que lo protege:**
1. `SizeGuideModal` + `ImgWithFallback` → `src/components/catalog/` (solo imports) · `catalogo-card-carrito`, `variantes-tallas`.
2. `catalog-types.ts` (solo tipos) · `tsc --noEmit`.
3. `variants.ts` + `VariantSelector` (unifica con `ProductoDetalle`) · `variantes-tallas`, `variantes-divisa`, `catalogo-filtro-talla`, `catalogo-precio-unico`.
4. `BusinessInfoPanel`, `WhatsAppFab`, `HeroBanner`, `CategoryCircles` (presentacionales) · `catalogo-nav-unica`, `catalogo-clasico-estado-url`.
5. `ProductCardItem`, `ProductShelves` · `catalogo-card-carrito`, `catalogo-precios`.
6. `useCatalogSearch`, `useCatalogFilters` · `catalogo-busqueda-*`, `busqueda-codigos`, `catalogo-estado-url`.
7. `useScrollSpy`, `useProductModal` (refs/listeners; cobertura débil hoy).
8. Checkout (`useCheckoutForm/Data`, `submitOrder`, pasos): toca dinero y el 429. **Antes** agregar test del 429 y de `whatsapp_url` nulo y correr `npm run test:consistency`.
9. Unificar `CartContext`/`CartDrawer` con premium y carta (decidir antes si el clásico adopta `cart-check` y `track`: cambia comportamiento y el límite premium/genérico del plan).
Limitación: los specs se asignaron por nombre (no verifiqué cuáles apuntan al clásico); la similitud sale de conteo de diff; el CLS por código se estimó por ausencia de atributos (el CLS medido en producción fue 0).

## 7. Decisiones/pendientes para Carlos
1. Pasar los slugs reales (consulta de §0) para cerrar los 8 negocios y los casos «pocas fotos / sin fotos».
2. Priorizar **H1–H4** (P1) antes del rediseño: el rediseño no toca la API, pero F3 cablea el pedido y deben ir antes de multiplicar tráfico.
3. Decidir si el genérico adopta `cart-check` (clásico no lo llama): afecta el «piso» del plan 360.
4. Medir LCP con la meta del plan: hoy 5.0–9.9 s contra 2.5 s; la causa principal son imágenes sin optimizar, no el JS (221 KB).

## Entrega
- Este archivo es lo único que se commitea. Capturas, `hallazgos.json` y `scripts/audit-catalogo-publico.mjs` quedan locales sin versionar en el worktree `C:\laragon\www\activopos-c-audit` (el prompt pidió capturas locales y solo el .md en el commit).
