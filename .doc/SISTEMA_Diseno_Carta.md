# SISTEMA DE DISEÑO — Carta (plantilla `carta`) · v1 · 2026-12-14
Ley visual aprobada por Carlos: dirección D · Fusión cuadrado + recorte, derivada del menú impreso del diseñador (CafeConbike_Menu_v2, Draft B «Recorte»). La carta web sigue la línea del impreso. Nada se inventa fuera de esto.

## Paleta (tokens nuevos en tokens.css, prefijo --carta-)
- --carta-carbon #2A2B30: portada, barra de categorías, bandas oscuras, barra de pedido
- --carta-carbon-2 #34353B: aro intermedio del plato, botón buscar
- --carta-papel #ECEBE6: fondo de lectura (secciones claras)
- --carta-mostaza #F9A600: acento (precios destacados, "+", chevrones, aro interior, pestaña activa)
- --carta-kaki #7E6B45: aro exterior del plato, frases en cursiva sobre papel
- --carta-arena #D8C9A3: cursivas sobre carbón
- --carta-oro #B49A5E: título de sección sobre carbón (p. ej. GOURMET)
- --carta-tinta-2 #55565C: descripciones sobre papel
- --carta-linea #D6D1C3: separadores sobre papel
Contraste: descripciones ≥ 4.5:1 sobre su fondo.

## Tipografía (autoalojada, woff2, subset latino, swap)
- Títulos, nombres de plato, precios, pestañas: Barlow Condensed 700/800, MAYÚSCULAS. Título de sección 40–46 px, nombre de plato 20–21 px, precio igual al nombre.
- Frase de sección ("Lo mejor de nuestra parrilla"): Fraunces itálica 400, 17–18 px.
- Cuerpo/descripciones: Barlow 400/500, 14 px, interlínea 1.4. Nunca < 12 px.

## Motivos (del impreso)
- Chevrones mostaza (SVG inline, aria-hidden) a los lados de la portada.
- Plato-rueda: círculo carbón con aros mostaza (4 px), carbón-2 (12 px) y kaki (12 px).
- Línea de puntos mostaza entre nombre y precio.
- Encabezado de sección tipo impreso: chip "01" + nombre de categoría espaciado + línea.
- Marca de agua de rueda de bicicleta: opcional, ≤ 8 % opacidad, nunca detrás de texto pequeño.

## Fotos (regla central)
1. Cuadradas siempre (1:1, object-fit cover, radio 14–20 px). Nunca recorte circular de la foto: trunca el producto.
2. Recorte (PNG transparente) solo en destacados (portada y "De la casa/Recomendado", máx. 6): la hamburguesa sale por encima del plato-rueda. Sin PNG transparente: foto cuadrada sobre el plato-rueda, sobresaliendo por arriba.
3. Sin foto → fila de texto (nombre · puntos · precio · descripción · botón +). Jamás cuadro vacío ni icono de relleno.
4. Listas: miniatura cuadrada 72 px a la izquierda cuando hay foto. Grillas/carrusel: 124–160 px con franja mostaza inferior de 4 px.
5. next/image o picture con dimensiones explícitas; LCP ≤ 2.5 s.

## Precios (interruptor existente catalog_price_display = 'usd_total_bs')
- Cada plato: solo dólares ($16). Variantes en filas con puntos (DOBLE · 12 / TRIPLE · 16) o "20 | 24".
- Total del pedido: $ y Bs. Pie: "Precios en dólares. Pago en bolívares a la tasa BCV del día: Bs. X" (tasa real del sistema, formateador src/lib/format-bs.ts, es-VE).
- Con 'both' (por defecto) se mantiene el comportamiento actual USD + Bs.

## Estructura
Portada carbón (logo, BURGERS. COFFEE. BIKES, plato-rueda con destacado, chevrones, frase cursiva) → barra de categorías fija (carbón, condensada, activa con subrayado mostaza 3 px) → secciones alternando papel / banda carbón → pie con tasa → barra de pedido fija (carbón, total $ + Bs, botón mostaza VER PEDIDO).
Textos como "BURGERS. COFFEE. BIKES" y frases de sección: tómalos de la configuración del negocio si existen; si no existen campos, muéstralos solo si el negocio los tiene, nunca inventados para otros negocios (en la semilla ZZ úsalos como ejemplo).

## Prohibido
Degradados decorativos, emojis, sombras de colores, más de un acento, fotos circulares, cuadros vacíos, textos < 12 px, táctiles < 44 px, textos inventados. Lo que falte: [PENDIENTE: …] visible.

## Alcance
- Solo src/app/catalogo-carta/[slug]/** y sus componentes, más tokens.css (--carta-*) y fuentes autoalojadas.
- No tocar /api/*, Prisma, panel, premium ni genérico.
- Si hoy la carta lee colores del negocio, conserva ese mecanismo y aplica la ley como valores por defecto.
- Destacados: productos marcados hoy como recomendados/de la casa. Imagen "recorte": si un producto tiene una segunda imagen PNG con transparencia, úsala en destacados (sin schema nuevo).

---

## Notas de implementación (rama feat/carta-d, 2026-12-15)
- **Cuándo aplica la ley completa:** `data-carta-ley="d"` en `carta-root` cuando el negocio está en la paleta por defecto
  (Brasa + casual, sin acento elegido) → `esLeyD()` en `util.ts`. Otra paleta, estilo "fine" o un acento elegido en el panel
  conservan sus colores (mecanismo de colores del negocio intacto). La estructura (fila de plato, foto cuadrada, chip de
  sección) es común; los motivos (chevrones, plato-rueda, puntos, "+") solo se ven con la ley.
- **Textos del negocio:** `settings.carta_lema` y `settings.carta_frase` (JSON de settings, sin schema nuevo). Sin valor no se
  muestra nada. La semilla ZZ (`scripts/seed-carta-demo.ts`) trae los ejemplos de la ley.
- **Botón de la barra de pedido:** conserva el texto "Ver mi pedido" (contrato de la suite E2E) en mayúsculas condensadas.
