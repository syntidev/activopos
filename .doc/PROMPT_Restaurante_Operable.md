# PROMPT — Módulo Restaurante operable (Lotes 1 a 4)

Autorizado por Carlos el 2026-12-06. Piloto real: Café ConBike (business_id 55).
Ejecutor: CLI-KDS, en su carpeta (la misma donde se construyó el módulo Restaurante, fases R1–R5). Base: `origin/main` (b1ae674 o posterior). CLI-C audita cada lote después del push (solo reporta).

**Regla del policía:** se ejecuta UN lote por sesión, en orden. Cada lote termina en push de su rama y espera la certificación visual de Carlos en móvil, tableta y escritorio. No se empieza el lote siguiente sin ese visto bueno. Al iniciar una sesión, Carlos dice qué lote toca: "Ejecuta el Lote N".

---

## 0. Reglas comunes (no negociables)

- Trabaja SOLO en la carpeta de CLI-KDS. Primer comando del lote: `git rev-parse --show-toplevel` y repórtalo. Si `git status` no está limpio al empezar, DETENTE y reporta qué hay (no lo borres, no hagas stash). Prohibido tocar `C:\laragon\www\activopos`, `git add .` y `git stash`.
- Rama nueva de cada lote SIEMPRE desde `origin/main` actualizado (`git fetch origin` primero), nunca desde ramas viejas de R1–R5.
- Lee antes de actuar: `CLAUDE.md`, `.doc/AGENTS.md`, `.doc/SYSTEM_MAP.md`, `.doc/PRD_Restaurante.md` y `.doc/ADR_Modelo_Restaurante.md` si existen.
- **Skills OBLIGATORIOS, invocados con la herramienta Skill al empezar el lote (no basta con nombrarlos):** /instinct-status · /impeccable craft · /frontend-design:frontend-design · /emil-design-eng · /ui-ux-pro-max:ui-ux-pro-max · /coding-standards · /code-review · /ponytail ultra. Lotes con API o migración, además: /api-design · /database-migrations · /security-review. Lote 4, además: /security-review con el agente security-reviewer.
- Si un skill no existe en esta instalación, dilo en el reporte; no lo inventes. El reporte final incluye la lista de skills que realmente se cargaron y qué cambió en el diseño por cada uno (una línea por skill).
- **Diseño para tableta y móvil:** las pantallas de salón y cocina se diseñan primero para tableta. Viewports obligatorios de validación: 375×812 (móvil), 768×1024 (tableta vertical), 1024×768 (tableta horizontal) y 1280×800 (escritorio). Áreas táctiles ≥ 48 px, separación ≥ 8 px entre botones, texto base ≥ 16 px en salón y ≥ 20 px en cocina, contraste AA, nada que dependa de hover.
- graphify query/explain antes de tocar cada archivo; `graphify update .` al final.
- TypeScript strict, cero `any`. CSS Modules + tokens existentes (si falta un token, créalo en tokens.css primero). Cero Tailwind, cero inline styles.
- `business_id` siempre de `getSession()`. Zod en cada endpoint. `requireRestauranteAccess` en toda ruta del módulo.
- USD y Bs juntos donde haya montos. Botones de al menos 48 px de alto en pantallas de salón y cocina.
- **Lenguaje de la interfaz:** español venezolano llano, sin palabras técnicas. PROHIBIDO en textos visibles: "servidor", "endpoint", "ruteo", "estación por defecto", "payload", "sincronizar", "draft". Escribe como si le explicaras a alguien que nunca usó un sistema. Ejemplo correcto: "Esta mesa se cancela y queda libre. No se cobra nada."
- Cambios quirúrgicos: no refactorizar lo que funciona. Sin `any`, sin fachadas (botón sin acción = no entregado).
- Datos de prueba solo en tenant 217 o en una base temporal. Jamás business 87, 33 ni 55.
- Base local: primero revisa si la base `activopos_kds` (usada en R1–R5) está al día: `npx prisma migrate status` con `DATABASE_URL` apuntando a ella (solo lectura). Si está al día, trabaja ahí con el tenant 217. Si tiene migraciones pendientes o fallidas, NO la migres: crea `activopos_rest_tmp`, `npx prisma db push` ahí, siembra el tenant 217 con el módulo activo y BÓRRALA al terminar. Nunca uses la base `activopos` (tiene una migración fallida) y nunca corras `prisma migrate deploy` en local. Prisma CLI ignora `DB_NAME`: usa `DATABASE_URL` en el entorno del comando.
- Si cambias `schema.prisma`: migración versionada aditiva en `prisma/migrations/` siguiendo la convención de `20261204000001_add_product_gender`, y reporta el SQL exacto.
- Sin merge a main ni deploy. Termina en push.

### Cierre obligatorio de cada lote
1. `npx tsc --noEmit` = 0 y `npm run build` = 0 (si `.next` se corrompe: `.\r.ps1 build`; jamás `rm -rf .next && npm run build`).
2. Capturas en `.doc/restaurante-operable/lote-N/` en los 4 viewports (375, 768, 1024, 1280) de cada pantalla tocada.
3. `git add` de archivos específicos, commit con firma `🤖 Agente: CLI-KDS | Sprint: restaurante-lote-N | Fecha: AAAA-MM-DD`.
4. `git push origin <rama>`; `git status` limpio; `git log origin/<rama> -3` mostrando el hash.
5. Reporte: hash y rama, archivos tocados, SQL de migración si hubo, salidas de tsc y build, rutas de capturas, base temporal borrada, lo que no se pudo cumplir.

---

## LOTE 1 — Salir de una cuenta y arreglar el móvil

Rama: `fix/restaurante-salidas-movil`

### 1.1 Cancelar una cuenta (bloqueante en producción)
Hoy no existe forma de cancelar una cuenta abierta por error: la mesa queda atrapada.
- Nuevo `POST /api/restaurante/cuentas/[id]/cancelar` con Zod `{ motivo?: string (máx 120) }`.
- Reglas en `src/lib/restaurante-cuenta.ts`, dentro de transacción:
  - Cuenta sin ítems, o solo con ítems sin enviar (`draft`): la puede cancelar quien la abrió o cualquier admin. Borra/anula los ítems `draft`.
  - Cuenta con ítems ya enviados a cocina: SOLO admin, con `motivo` obligatorio; los ítems enviados pasan a `void` y la cocina los ve tachados (comportamiento existente de anulación).
  - Cuenta con cobros (ventas no canceladas): NO se cancela; error claro "Esta cuenta ya tiene pagos. Anula primero la venta desde Ventas."
  - Resultado: `account_status = 'void'`, `closed_at = now`, la mesa queda libre (estado derivado), se registra `TableEvent` con usuario y motivo.
- UI en la cuenta del mesonero: botón visible "Cancelar mesa" (secundario, color de peligro) con confirmación en lenguaje simple. Si la cuenta está vacía, el texto de la pantalla vacía ofrece las dos salidas: "Agregar el primer plato" o "Cancelar esta mesa".
- La lista "Para hacer ahora" del salón: una cuenta vacía con más de 30 min muestra la etiqueta "Sin pedidos" y acceso directo a cancelar.
- La flecha de volver de la cuenta siempre regresa al salón en el área donde estaba.

### 1.2 Pantalla Estaciones y ruteo en móvil
La columna del nombre de categoría se aplasta y el texto sale vertical, letra por letra. En móvil cada categoría debe ser una tarjeta: nombre arriba en una línea, debajo el selector de estación y la casilla, a ancho completo.

### 1.3 Auditoría móvil completa del módulo
Recorre en los 4 viewports (375×812, 768×1024, 1024×768 y 1280×800): Salón (todas las áreas), editor de plano, detalle de mesa, abrir cuenta, cuenta del mesonero, agregar ítem, pre-cuenta, dividir, propina, cobro, transferir, juntar, Configurar (Salón, Modificadores, Estaciones y ruteo), KDS y reportes del módulo. Corrige todo desborde horizontal, texto cortado, botón menor de 44 px o elemento solapado. Lista en el reporte cada defecto encontrado y su arreglo.

### 1.4 Colores con significado
Los estados de mesa deben distinguirse sin depender solo del color: libre (blanco con borde), ocupada (azul), por cobrar (naranja), con platos listos (verde con contador y la palabra "Listo"), reservada (punteado), por limpiar (gris rayado). Cada tarjeta muestra una palabra corta del estado además del color. Tokens nuevos en tokens.css si hacen falta.

---

## LOTE 2 — Guía de primeros pasos y ayuda en lenguaje simple

Rama: `feat/restaurante-guia`

### 2.1 Lista de primeros pasos (dentro del módulo)
Al entrar a Salón o a Configurar del módulo, si la configuración está incompleta, se muestra arriba una tarjeta "Para empezar a usar el salón" con pasos marcados automáticamente según los datos reales (nada guardado a mano):
1. Crea tus áreas y mesas.
2. Crea los puntos de preparación (ej.: Cocina, Sándwiches, Barra).
3. Dile al sistema qué categoría va a cada punto.
4. Crea los usuarios: mesoneros y cocina.
5. Haz un pedido de prueba y envíalo.
Cada paso con un botón que lleva a la pantalla exacta. La tarjeta desaparece cuando los 5 están listos y se puede reabrir desde "Ver guía".

### 2.2 Pantallas vacías y avisos que guían
- "Enviar a cocina" sin ningún punto de preparación creado: aviso "Todavía no hay a dónde enviar. Crea un punto de preparación (Cocina, Barra…)" con botón que lleva allí. Nunca un botón que no hace nada.
- Toda pantalla vacía del módulo dice qué hacer y tiene el botón para hacerlo.
- Renombrar en la interfaz (solo textos, no código ni base de datos): "Estaciones" → "Puntos de preparación"; "Ruteo por categoría" → "¿A dónde va cada categoría?"; "No pasa" → "No va a cocina"; "Requiere preparación" → "Hay que prepararlo".
- Quitar de la interfaz las frases técnicas actuales ("los montos se calculan en el servidor…") y dejar mensajes de uso.

### 2.3 Ayuda del módulo
- `src/lib/help-content.ts`, entrada `restaurante`: reescribir en lenguaje simple con estas guías cortas (pasos de 1 línea): abrir una mesa, tomar el pedido, enviar a cocina, saber que un plato está listo, cobrar, dividir la cuenta, cancelar una mesa, juntar y cambiar mesa, preparar la cocina, crear mesoneros.
- Agregar entrada `kds` con: qué significa cada color y columna, cómo marcar "Listo", cómo activar el sonido.
- Que ambas sean alcanzables desde la grilla de ayuda (`HELP_CARDS` y `TITLE_TO_MODULE` en ayuda/page.tsx) y desde el botón de ayuda flotante en sus pantallas.

---

## LOTE 3 — Cocina visual y con voz

Rama: `feat/restaurante-cocina-voz`

Contexto real: en el piloto, el personal de cocina no lee. La pantalla va en la ventana de comunicación, lejos del aceite, y la persona de caja o quien despacha marca los platos como listos. La voz reemplaza el grito de la cajera. El área de sándwiches sí lee y usa la pantalla normal.

### 3.1 Opciones por punto de preparación (configurables)
En cada punto de preparación agregar (migración aditiva si son columnas nuevas; si ya existe un campo JSON de ajustes, úsalo y repórtalo):
- `display_mode`: `texto` (actual, por defecto) | `visual`.
- `voice_enabled`: boolean (por defecto false).

### 3.2 Modo visual del KDS
Cuando el punto está en `visual`, cada comanda muestra: número de mesa enorme, y por ítem la FOTO del producto (primera imagen de `Product.images`; si no tiene, un ícono de su categoría o la inicial grande en un círculo de color), la cantidad en número grande ("×2"), y los modificadores como íconos/etiquetas cortas con color. El color del borde marca el tiempo (verde, ámbar, rojo según los umbrales existentes). Botón "Listo" grande. Sin precios. Legible a 2 metros en una tableta de 10 pulgadas.

### 3.3 Voz
- Al llegar ítems nuevos a un punto con `voice_enabled`, la tableta de ese punto dice en voz alta, en español: "Mesa 5. Dos hamburguesas clásicas, una sin cebolla." Usa `window.speechSynthesis` con voz `es-*` (preferir es-VE/es-US/es-ES en ese orden), sin servicios externos.
- Cola: los anuncios no se pisan; se dicen en orden.
- Botón "Repetir" por comanda.
- El navegador exige un toque para habilitar audio: pantalla de inicio "Toca para activar el sonido y la voz", y aviso visible si la voz no está disponible en ese equipo.
- Nombre hablado del producto: si existe un campo de nombre corto úsalo; si no, el nombre del producto. Reporta qué usaste.

### 3.4 Cajera como despacho
La persona de caja (admin o cashier) puede ver un tablero "Despacho" con todas las comandas de todos los puntos y marcar "Listo" y "Entregado", para que la cocina no tenga que tocar nada. Reutiliza `EstacionKds` con la vista "Todas"; no dupliques lógica.

---

## LOTE 4 — Tableta compartida con usuarios por PIN

Rama: `feat/restaurante-tableta-pin`

### 4.1 Dispositivo del local
- El admin, desde Configurar del módulo, marca un equipo como "Tableta del local" (genera un token de dispositivo de larga duración, guardado en cookie httpOnly, revocable desde el panel; lista de tabletas activas con nombre y último uso).
- Nuevo modelo para el dispositivo (migración aditiva) y PIN de 4 dígitos por usuario `waiter`/`kitchen`/`cashier`, guardado con hash (bcrypt/argon2, nunca en claro).

### 4.2 Entrada rápida
- En una tableta del local, la pantalla de inicio muestra los nombres de los usuarios del negocio con rol de salón o cocina como tarjetas grandes. Toque en el nombre → teclado numérico grande → PIN → entra directo a su pantalla (mesonero: Salón; cocina: su punto).
- Botón siempre visible "Cambiar de usuario". Cierre automático tras inactividad configurable (por defecto 5 min) que vuelve a la pantalla de nombres.
- Rate limit por usuario y dispositivo: 5 intentos fallidos bloquean 5 min. El PIN solo funciona en tabletas del local registradas; fuera de ellas sigue el login con correo y contraseña.
- El admin asigna o reinicia el PIN desde la pestaña Usuarios.

### 4.3 Seguridad (obligatorio)
- `/security-review` sobre todo el lote: sesión por PIN limitada al negocio del dispositivo, roles respetados por el middleware actual, token de dispositivo revocable, sin enumeración de usuarios fuera del dispositivo registrado, PIN nunca en logs ni respuestas.

---

## Fuera de alcance de los 4 lotes
POS general, Carta/catálogo, precios, inventario, finanzas, módulos de otros tenants, impresión térmica por punto de preparación (lote futuro), cola sin conexión (lote futuro).
