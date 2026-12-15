# INFORME — Catálogo genérico 360 · F0 (benchmark + diagnóstico)
Fecha: 2026-12-15 · Modo: DISEÑO (sin cambios en `src/`) · Rama: `docs/generico-360-f0` desde `origin/main` 609347e
Autor: investigador de diseño en la nube (tarea programada). Base: `claude/PLAN_Catalogo_Generico_360.md`.

> **Antes de dibujar, una advertencia.** El plan supone que el problema del genérico es estético ("subir el piso").
> El diagnóstico dice otra cosa: [Seguro] **5 de los 15 problemas más visibles no son de estilo sino de verdad y
> de reglas selladas** (punto "Abierto" fijo, estrellas falsas, venta por peso ignorada, grilla fuera de
> `AdaptiveGrid`, Bs con formato distinto en pantalla y en WhatsApp). Un rediseño que solo cambie la piel los
> heredaría. F1 debe arrancar por ahí, no por los tokens.

**Cómo se midió.** Build de producción (`npm run build` EXIT_REAL=0 + `next start` :3001) contra la base temporal de
la nube. Negocio sintético **ZZ Variedades Aurora** (`zz-variedades-360`, id 268 en la base temporal): 6 categorías,
26 productos (20 con foto real de stock, 6 sin foto, 2 agotados, 1 con tallas S/M/L con M agotada, 1 por peso),
tasa manual 280,50, logo y portada. Nunca datos de 33/55/87. Semilla: fuera del repo (scratchpad), solo base temporal.
Capturas reales a 390, 360 y 1280 en `.doc/generico-360/actual/` (79 archivos) y benchmark a 390 en
`.doc/generico-360/benchmark/` (20 archivos).

---

## 1. Diagnóstico — los 15 problemas más visibles

Escala: **P1** rompe confianza o regla sellada · **P2** fricción de compra · **P3** pulido.
Captura de referencia entre paréntesis (prefijo = ancho).

| # | Sev | Problema | Evidencia | Captura |
|---|---|---|---|---|
| 1 | P1 | **Punto verde "Abierto" siempre encendido**, aunque el negocio esté cerrado. Es una fachada (Principio 5). | [Seguro] `CatalogoGrid.tsx:717`, `aria-label="Abierto"` fijo, no lee `catalog_hours` | 390-01-portada |
| 2 | P1 | **Estrellas vacías "☆☆☆☆☆ Sin reseñas" en cada tarjeta.** No hay sistema de reseñas; el comentario del código lo admite ("señal de tienda real"). Ruido + señal negativa (parece que nadie compra). | [Seguro] `CatalogoGrid.tsx:630-635` | 390-02-listado |
| 3 | P1 | **Venta por peso ignorada.** El jabón "por kg" sale con stepper entero "1", sin "/kg" ni decimales. Viola el paradigma `sale_mode=weight → input decimal`. Si un producto solo tiene `price_per_kg_usd`, se pinta como precio por unidad. | [Seguro] 0 menciones de `sale_mode`/`kg` en `catalogo/[slug]`; `page.tsx:153` | 390-10-ficha-por-peso |
| 4 | P1 | **Bs secundario hasta casi desaparecer.** $ a 28-32 px negro; Bs a ~11 px gris claro (tarjeta, ficha, carrito). La regla sellada pide ambos "simultáneos"; hoy el Bs es letra pequeña. 147 de 332 textos de la portada miden <12 px. | [Seguro] medición DOM a 390 | 390-06-ficha-con-foto, 390-11-carrito |
| 5 | P1 | **Formato de Bs distinto en pantalla y en WhatsApp:** pantalla `Bs. 12.622,50`, mensaje `Bs. 12,622.50`. El cliente compara y duda. | [Seguro] URL `wa.me` capturada en la prueba | 390-14-checkout-pago |
| 6 | P1 | **Grilla fuera de `AdaptiveGrid`** (regla sellada). A 1280, "Destacados" con 5 productos deja 4 + 1 huérfano pegado a la izquierda; "Calzado" deja hueco a la derecha. Relacionados en ficha: 2 + 1 huérfano. | [Seguro] `catalogo.module.css:846-881` usa `grid-template-columns` propio | 1280-portada-scroll-1, 390-06b-ficha-completa |
| 7 | P2 | **Portada muda.** La imagen de portada ocupa 40 % del primer pantallazo sin título, sin propuesta, sin botón; el nombre del negocio solo aparece en 14 px en la cabecera. | [Seguro] | 390-01-portada, 1280-01-portada |
| 8 | P2 | **LCP de la portada 6,8 s** (mediana de 3, 390 px, CPU ×4, 1,6 Mbps, 150 ms). El LCP es la imagen de portada: sin `fetchpriority`, sin `srcset`, `<img>` crudo. Meta del plan: ≤ 2,5 s. Listado 1,7 s y ficha 1,5 s sí cumplen. CLS = 0 en las tres. | [Seguro] en local; [Probable] peor en el VPS (falta TTFB real) | — (tabla §1.1) |
| 9 | P2 | **Doble cromo arriba:** dos filas de cabecera (~100 px) + en el listado título genérico "Catálogo de Productos / Todos los productos disponibles", buscador repetido (lupa + campo) y "26 productos" + "Mostrando 20 de 26". Primer producto a 270 px del borde. | [Seguro] | 390-02-listado |
| 10 | P2 | **Tarjeta saturada:** sello "Especial", píldora de stock ("10 uds.", "Últimas 4"), categoría, estrellas, $ y Bs y botón, todo en ~170 px de ancho; borde superior de color. Cinco señales compiten; ninguna manda. | [Seguro] | 390-02-listado |
| 11 | P2 | **Sin foto = letra gigante gris** ("S", "J", "A") en un recuadro del tamaño de una foto. En la ficha ocupa 300 px de pantalla. Parece contenido roto. | [Seguro] | 390-08-ficha-sin-foto, 390-listado-scroll-2 |
| 12 | P2 | **Checkout en 2 capas y 3 pasos** (modal encima del cajón). El paso 3 muestra "Bolívares" y "Pago móvil" como campos, no como opciones; el botón "← Volver" se parte en dos líneas. El bloqueo "Tienes pedidos pendientes por confirmar" (tope por teléfono) aparece **recién en el paso 3**, tras rellenar todo. | [Seguro] | 390-12/13/14-checkout, 390-17-error-pedidos-pendientes |
| 13 | P2 | **Confirmación efímera y con texto falso:** "¡Gracias por tu compra!" (no hay compra, hay pedido sin pagar), sin número de pedido, y desaparece sola a los 3 s mientras el cliente está en WhatsApp. Al volver no queda rastro. | [Seguro] `CartDrawer.tsx:315-326` | 390-16-pedido-enviado |
| 14 | P3 | **Objetivos táctiles < 44 px:** botón "+" de tarjeta 34 px, chips de categoría 35 px, "Ver todos →" 18 px, enlaces de miga 21 px. | [Seguro] medición DOM | 360-02-listado |
| 15 | P3 | **Copias y detalles sueltos:** "Mi Pedido / Shopping Bag" (inglés), "Recibimos bolívares a tasa BCV" (relleno), nombres truncados en el carrito, relacionados con un diseño de tarjeta distinto al de la grilla y sin marcar el agotado (Alpargata), el scroll vive en un `div` interno y no en la página (la barra del navegador móvil no se oculta, se pierde restauración de scroll). | [Seguro] | 390-11-carrito, 390-06b-ficha-completa |

**Lo que funciona y hay que conservar** [Seguro]: búsqueda tolerante con chips de categoría al no encontrar y salida
"¿No lo ves? Pregúntanos" (390-05); agotado visible con "Consultar disponibilidad por WhatsApp" (390-09); talla
agotada tachada (390-07); total del checkout con $ y Bs juntos; mensaje de WhatsApp completo (líneas, $ y Bs, tasa,
pago y entrega); CLS 0; sin desbordamiento horizontal a 360.

### 1.1 Rendimiento medido (mediana de 3, 390 px, CPU ×4, red 1,6 Mbps / 150 ms, servidor local)

| Pantalla | FCP | LCP | Elemento LCP | CLS | JS | Imágenes |
|---|---|---|---|---|---|---|
| Portada | 1,17 s | **6,80 s** | imagen de portada | 0 | 238 KB | 516 KB (6) |
| Listado | 1,16 s | 1,74 s | 1.ª foto de producto | 0 | 238 KB | 181 KB (3) |
| Ficha | 0,89 s | 1,46 s | foto principal | 0 | 227 KB | 57 KB (1) |

[Inferido] En el VPS hay que sumar el TTFB real y que las fotos subidas por el dueño suelen pesar más que las de
prueba. First Load JS del build: 199 KB portada, 197 KB listado, 188 KB ficha.

---

## 2. Benchmark (6 referentes + 1)

Capturas reales a 390 en `.doc/generico-360/benchmark/` para LLEVA, Tenda, Tiendanube, Shopify Dawn, ChatPedido y
catálogo de WhatsApp. **Kyte y PedidosYa respondieron 403** a la navegación automatizada: van descritos desde su
documentación. **Mercado Shops cerró el 31-12-2025** (pasó a "Mi Página" de Mercado Libre) y la pestaña Shop de
Instagram ya no existe; por eso se reemplazaron. Marcas: [Visto] en captura · [Documentado] doc oficial · [Inferido].

### LLEVA (camilashop.lleva.app) — la referencia que ya cita CLAUDE.md
[Visto] Cabecera de una fila: logo + nombre + **selector $/Bs** + carrito; segunda fila con lupa, menú y chips de
categoría fijos. Banner, luego categorías como **tarjetas grandes con foto y conteo** (2×2), luego secciones por
categoría. Tarjeta: foto cuadrada sobre fondo claro, nombre, categoría, SKU, precio y "+" naranja de 44 px.
- Copiar: chips de categoría fijos bajo la cabecera · categorías como tarjetas con foto (no círculos) · "+" grande y único en la tarjeta.
- Evitar: **el selector $/Bs** — choca con nuestra regla sellada (ambos a la vez, sin toggle); además la tarjeta muestra solo $.

### Tenda (tutenda.app, Venezuela) — competidor directo
[Visto] Banner, logo superpuesto + nombre + dirección, buscador ancho, chips "Todos 114 / Disponibles 114 / Destacados",
selector "Precios pagando con: Pagomóvil · USD BCV". Tarjeta: foto cuadrada, nombre 2 líneas, **"Detal $9,00" +
"Mayorista desde $5,00"** y "Ver disponibilidad". Ficha: "DISPONIBLE", precio grande, barra inferior fija con
precio + cantidad + "Agregar al carrito". [Documentado] Tasa BCV automática, pedido en un solo WhatsApp.
- Copiar: chip "Disponibles" como filtro de primer nivel · **barra inferior fija en la ficha** con precio y cantidad · precio mayorista por cantidad mínima (ya existe `wholesale_price_usd`).
- Evitar: precio que cambia según método de pago elegido en un desplegable: confunde al comparar y esconde el Bs.

### Tiendanube — diseño Amazonas (amazonas-fashion.mitiendanube.com)
[Visto] Barra de anuncio amarilla ("Envío gratis a partir de…"), cabecera con logo, lupa, carrito, menú; carrusel
hero a pantalla completa; "Destacados" en carrusel; "Nuestra colección" con banners; tarjeta con botón negro
"COMPRAR" + ojo de compra rápida; video; aviso de cookies fijo abajo.
- Copiar: barra de anuncio fina (ej. "Delivery en Valencia · Tasa BCV 280,50") · compra rápida desde la tarjeta · agotados al final del listado [Documentado].
- Evitar: portada de revista (hero gigante + banners + video) antes del primer producto: en 390 el primer precio aparece tras 2 pantallazos.

### Shopify Dawn (theme-dawn-demo.myshopify.com)
[Visto] Anuncio fino, cabecera de una fila (menú · marca centrada · lupa · carrito), hero con titular y CTA, grilla
2 columnas con **fondo neutro uniforme y misma proporción para todas las fotos**, nombre y precio en texto sobrio,
sin adornos. Ficha: galería 1/22 con flechas, precio tachado + sello "Sold out", variantes como chips tachados,
stepper de cantidad.
- Copiar: una sola proporción de imagen con fondo neutro (ordena fotos heterogéneas) · tipografía sobria, precio como dato y no como cartel · variantes agotadas tachadas pero visibles.
- Evitar: el minimalismo extremo de tarjeta (sin botón, precio en texto fino): con $ + Bs y pedido por WhatsApp hace falta un CTA visible.

### ChatPedido (vemitienda.com.ve) — pedido por WhatsApp, Venezuela
[Visto] Cabecera con logo, nombre, **insignia "Abierto"**, zona, "25-40 min", botón "Pagos"; buscador; pestañas de
categoría fijas con scroll-spy; "Los más pedidos" en riel; secciones; tarjeta con descripción 2 líneas, "USD 10,00"
y "+" circular de 44 px.
- Copiar: estado abierto/cerrado **real** + tiempo de entrega arriba · pestañas de categoría con scroll-spy (una sola página larga) · "Los más pedidos" como único bloque editorial.
- Evitar: catálogo vacío mostrado como `No encontramos productos para ""` [Visto en otra tienda]: parece error.

### Catálogo de WhatsApp Business
[Visto] El enlace público solo dice "abrir la app": no muestra productos en la web. [Documentado] Colecciones,
hasta 10 fotos por artículo, carrito que se envía como un solo mensaje.
- Copiar: el pedido como **un solo mensaje** ordenado (ya lo hacemos) · colecciones con enlace propio para compartir en estados · varias fotos por producto.
- Evitar: depender de la app: no indexa y pierde a quien llega desde computador.

### Kyte (kyteapp.com) y PedidosYa — solo documentación
- Kyte [Documentado]: catálogo sincronizado con el stock del POS, color de marca como única personalización, zonas de delivery con tarifa, pedidos de todos los canales en un "Order Center". Copiar: color único de marca como techo del plan bajo; zonas con tarifa sumadas antes del WhatsApp. Evitar: dar a elegir 3 modos de vista (Grid/List/Instaview).
- PedidosYa [Documentado + Inferido]: categorías como pasillos, "+" que se convierte en "− 1 +" en la tarjeta, barra de carrito fija abajo. Evitar: "sustituto si se agota".

### 2.1 Patrones que se repiten en 3+ referentes
1. **Chips/pestañas de categoría fijas arriba** (LLEVA, Tenda, ChatPedido, PedidosYa).
2. **Una sola fila de cabecera** con logo, nombre y carrito (LLEVA, Tenda, Dawn, ChatPedido).
3. **"+" grande en la tarjeta / compra rápida sin abrir ficha** (LLEVA, ChatPedido, Tiendanube, PedidosYa).
4. **Barra inferior fija** con precio/total y acción (Tenda ficha, ChatPedido, PedidosYa).
5. **Proporción de foto única** y fondo neutro (Dawn, LLEVA, Tenda).
6. **Pedido = un solo mensaje de WhatsApp** con todo dentro (Tenda, ChatPedido, WhatsApp, Kyte).

Nadie del benchmark muestra $ y Bs a la vez en la tarjeta **de forma legible**: es la oportunidad diferencial de ActivoPOS.

---

## 3. Inventario de piezas

### 3.1 Genérico (`src/app/catalogo/`) — 8.892 líneas
| Archivo | Líneas | Notas |
|---|---|---|
| `[slug]/catalogo.module.css` | 3.464 | 15 hex, 35 `rgba(` crudos, 364 px, 24 media queries |
| `[slug]/CatalogoGrid.tsx` | 1.647 | cliente; cabecera, portada, filtros, grilla, tarjeta, info, todo junto |
| `[slug]/CartDrawer.tsx` | 960 | carrito + checkout 3 pasos + celebración |
| `[slug]/productoDetalle.module.css` | 613 | |
| `[slug]/ProductoDetalle.tsx` | 471 | ficha |
| `[slug]/page.tsx` | 287 | portada (servidor) |
| `[slug]/productos/page.tsx` | 238 | listado (servidor) |
| `[slug]/p/[id]/page.tsx` | 213 | ficha (servidor) |
| `[slug]/CatalogFooter.tsx` | 185 | |
| `[slug]/CartContext.tsx` | 117 | |
| resto (`SizeGuideModal`, `not-found`, `layout`, `catalogUtils`, `CartHeaderButton`, `[doc]`, `no-disponible`) | ~660 | |

### 3.2 Compartidas (`src/components/catalog/`) — 1.059 líneas — **no romper**
| Pieza | Genérico | Premium | Carta |
|---|---|---|---|
| CatalogSeo, LegalPage, PlatformCredit, CobroFlags | ✔ | ✔ | ✔ |
| CatalogSearch, CatalogListExtras, CatalogAutoLoad, CheckoutPaymentKind, CheckoutFinancing, FinancingNote | ✔ | ✔ | — |
| CatalogLinks, SlideImage | — | ✔ | ✔ |
| SinResultados, CookieNotice, useHeaderSolid, useFooterVisible | — | ✔ | — |

[Seguro] Ningún archivo de `catalogo-premium/` ni `catalogo-carta/` importa de `catalogo/[slug]/`: el genérico se
puede reescribir sin romperlos **siempre que no se toquen las 10 piezas compartidas de arriba** (o se cambien
con sus pruebas de premium/carta).

### 3.3 Exclusivo premium hoy (`src/app/catalogo-premium/`, 43 componentes, 8.458 líneas)
HeroGrilla, CarteleraGrid, LandingSections, NovedadesSection, DeportesVitrina, MarcasLista + rutas `/marca/[marca]`
y `/marcas`, CategoriasLista, Riel, guía Garmin (`/guia/garmin`), SizeGuideModal propio, AnnouncementPopup,
MobileTabBar (barra inferior), FilterPanel/BarraFiltros, PrecioDual/PrecioDivisa, ProductCard propio,
ImgWithFallback, TiendaPagina, Tienda404. Usa `AdaptiveGrid`; el genérico no.
[Seguro] `CatalogoGrid`, `CartDrawer`, `ProductoDetalle` y `CartContext` de premium son **bifurcaciones** del
genérico (1.959 / 1.053 / 873 / 158 líneas): cada arreglo se hace dos veces.

### 3.4 Carta (`src/app/catalogo-carta/`, 19 componentes, 1.658 líneas)
Independiente y compacta (CartaHome 261, CartaCarrito 338). [Probable] Es el mejor modelo de tamaño para el
genérico partido en piezas: la carta hace portada + lista + ficha + carrito en un quinto de las líneas.

---

## 4. Recomendación (1 página)

### Dirección A — "Vitrina clara"
Idea: tienda sobria tipo Dawn con el pulso local de LLEVA. Ordena fotos desiguales de PYME y hace del $ + Bs el dato estrella.
- Rasgos: (1) cabecera de **una fila** (logo, nombre, estado abierto/cerrado real, carrito) + chips de categoría fijos debajo; (2) tarjeta **4:5 con fondo neutro** y `object-fit: contain`, nombre 2 líneas, **bloque de precio a dos líneas con el mismo peso** (`$9.50` / `Bs. 2.664,75` en ≥14 px), un solo "+" de 44 px, sin estrellas ni sellos salvo "Agotado"; (3) portada = **banda de identidad** (portada recortada a 160 px + nombre, horario, zona, "Pedir por WhatsApp") y la grilla empieza en el primer pantallazo.
- Le gana a lo actual: problemas 2, 4, 7, 9, 10, 11 resueltos por diseño; LCP baja porque la portada deja de ser una foto de 250 KB.

### Dirección B — "Mostrador rápido"
Idea: una sola página larga tipo ChatPedido/PedidosYa, pensada para abastos, comida y variedad: se compra sin salir del listado.
- Rasgos: (1) **pestañas de categoría con scroll-spy** y secciones en una sola página (sin `/productos` separado en móvil); (2) tarjeta horizontal o 2 columnas con **"+" que se vuelve "− 1 +"** dentro de la tarjeta (decimal en `kg` para venta por peso); (3) **barra inferior fija** "Ver pedido · 3 artículos · $52.50 · Bs. 14.726,25" que abre un checkout de **una sola pantalla** (contacto, entrega, pago) con el número de pedido persistente al volver de WhatsApp.
- Le gana a lo actual: problemas 3, 12, 13, 14 resueltos por estructura; menos toques hasta el pedido (hoy: tarjeta → ficha → agregar → cajón → modal × 3 pasos).

[Opinión] Para el piso genérico conviene **B en móvil con la tarjeta de A**: la mayoría de tenants del plan bajo
venden variedad, no moda. Pero es una apuesta sin el dato de cuántos negocios usan cada plantilla y de qué rubro
son (consulta pendiente en el VPS: `SELECT catalog_template, segment, COUNT(*) FROM businesses GROUP BY 1,2;`).

### Línea "piso genérico / techo premium" (concreta)
| Piso genérico 360 (todos los planes) | Techo premium (se paga) |
|---|---|
| Un color de marca + logo + 1 imagen de portada (banda, no hero) | Hero grilla, carrusel de portadas, CarteleraGrid, vitrinas por deporte/marca |
| Cabecera 1 fila, chips de categoría, buscador tolerante | Páginas de marca, filtros avanzados (talla, género, rango de precio) |
| Tarjeta única con $ y Bs legibles, estados agotado/sin foto resueltos | Riel "Novedades", destacados editoriales, popup de anuncio |
| Ficha con galería, variantes, venta por peso, barra fija | Guías (tallas EU, Garmin), evento/kit |
| Carrito + checkout 1 pantalla + nº de pedido persistente | Dominio propio, analítica avanzada |
| Estado abierto/cerrado real según horario | Tipografía display y paleta propia más allá del color de marca |
| LCP ≤ 2,5 s, CLS ≤ 0,05, toques ≥ 44 px | — |

### Condiciones para F1 (antes de cualquier CSS)
1. Quitar las dos fachadas (punto "Abierto" fijo, estrellas) y unificar el formato de Bs pantalla/WhatsApp.
2. Venta por peso en catálogo: decimal + "/kg" en tarjeta, ficha y carrito ([Probable] toca CLI-A: verificar que `/api/catalog/[slug]/order` acepte `qty` decimal; no se comprobó).
3. Grillas del genérico en `AdaptiveGrid` (regla sellada).
4. Decidir si genérico y premium comparten `CartDrawer`/`ProductoDetalle` (hoy bifurcados): si no se decide, el 360 crea una tercera copia.

### Hilos abiertos
- Falta el dato del VPS (plantillas × rubro) para elegir entre A y B con evidencia.
- Kyte y PedidosYa sin captura (403 a navegador automatizado).
- LCP medido en local; repetir contra el VPS con una foto real de portada.
- Fuera de alcance, solo se reportan (no se corrigió nada): fachadas #1 y #2, venta por peso #3, formato Bs #5, grilla fuera de `AdaptiveGrid` #6.

### Fuentes del benchmark
- https://camilashop.lleva.app · https://dmaxstoreve.tutenda.app · https://tutenda.app/
- https://amazonas-fashion.mitiendanube.com/ · https://www.tiendanube.com/tienda-disenos-nube/amazonas · https://ayuda.tiendanube.com/es_AR/diseno-amazonas/como-personalizar-mi-diseno-amazonas
- https://theme-dawn-demo.myshopify.com · https://www.shopify.com/blog/dawn-shopify-theme · https://github.com/Shopify/dawn
- https://vemitienda.com.ve/c/donatellos-pizza/23aa8e1a-8668-4640-9b99-1ce5e32254b7
- https://www.whatsapp.com/catalog/584126448605 · https://blog.whatsapp.com/making-it-easier-to-shop-on-whatsapp-with-carts?lang=es · https://whatsappbusiness.com/es-la/resources/resource-library/whatsapp-business-app-resources-whatsapp-business-catalog/
- https://kyteapp.com/engage/digital-catalog · https://docs.kyteapp.com/en/articles/12702900-how-to-activate-and-set-up-your-online-catalog
- https://www.prnewswire.com/mx/comunicados-de-prensa/pedidosya-realiza-la-mayor-innovacion-tecnica-y-de-diseno-de-su-historia-para-mejorar-la-experiencia-del-usuario-302510804.html
- https://marketing4ecommerce.mx/mercado-libre-mercado-shops-mi-pagina-2025/ · https://www.marketingdive.com/news/instagram-removes-shop-tab-social-commerce-marketing-tiktok/640246/
