# LOTE GÉNERO — Claude Code (app), repo C:\laragon\www\activopos-b

Autorizado por Carlos. Un solo agente hace backend + formulario + catálogo, en este orden. Producción activa: cero improvisación.

## 0. Reglas (no negociables)
- Trabaja SOLO en C:\laragon\www\activopos-b. Prohibido tocar C:\laragon\www\activopos, git add . y git stash.
- Lee CLAUDE.md, .doc/AGENTS.md y .doc/SYSTEM_MAP.md antes de actuar. Skills: /instinct-status /code-review /security-review /api-design /database-migrations /coding-standards /frontend-design:frontend-design /ponytail ultra
- graphify query/explain ANTES de tocar cada archivo; graphify update . al final.
- TypeScript strict, cero any. CSS Modules y tokens existentes (cero colores nuevos, cero Tailwind, cero inline styles). business_id siempre de getSession().
- Cambios quirúrgicos: no renombrar, no refactorizar, no agregar filtros ni campos extra. Si algo no está claro, detente y repórtalo; no asumas.
- Pruebas solo en tenant 217. Jamás business 87 ni 33.
- NO merge a main. NO deploy. Tu trabajo termina en push de la rama.

## 1. Rama
git fetch origin && git switch -c feat/genero-producto origin/main

## 2. Qué se construye
Campo `gender` en Product para clasificar hombre / mujer / unisex / niños y filtrar el catálogo premium. Nulo = sin clasificar (el producto queda exactamente igual que hoy).

### 2.1 Backend
- prisma/schema.prisma: en model Product agregar `gender String? @db.VarChar(10)`. Sin índice, sin enum.
- Nuevo src/lib/genero.ts: GENEROS = ['hombre','mujer','unisex','ninos']; etiquetas Hombre / Mujer / Unisex / Niños; isGenero(); normalizarGenero(texto) tolerante a mayúsculas y tildes ("Niños"→'ninos', "NIÑOS", "Hombre"); generoCoincide(productGender, filtro): filtro 'hombre' acepta hombre+unisex; 'mujer' acepta mujer+unisex; 'ninos' solo ninos.
- Zod `z.enum(GENEROS).nullable().optional()` en POST /api/products y PUT /api/products/[id]; persistir en src/lib/product-create.ts. GET debe devolver gender.
- src/lib/product-editable.ts: gender en ApiProductDetail y toEditable (Duplicar hereda el género).
- Importador Excel (src/app/api/products/import-excel/route.ts y su template): columna NUEVA "Género" al FINAL (los Excel viejos siguen funcionando). Acepta Hombre/Mujer/Unisex/Niños (cualquier mayúscula/tilde). Vacío: en producto nuevo = null; en producto existente NO modifica. Valor inválido = error de esa fila con mensaje claro, no aborta el resto.
- Migración: revisa cómo se aplicaron los últimos cambios de schema (git log -5 -- prisma/schema.prisma y carpeta prisma/migrations) y sigue ESA convención. Si hay carpeta de migraciones, crea la migración con el ALTER TABLE ADD COLUMN gender VARCHAR(10) NULL del nombre real de tabla (verifica @@map). Reporta cuál convención usaste.

### 2.2 Formulario de producto
- useProductForm + ProductModal(EditableProduct) + ProductFormLayout: un `<select>` "Género" junto a subcategoría/marca con opciones: Sin clasificar (valor vacío → null), Hombre, Mujer, Unisex, Niños. Mismo estilo de los selects existentes. Guarda y carga en nuevo, editar y duplicar.

### 2.3 Catálogo premium (solo /catalogo-premium; el /catalogo estándar NO se toca)
- Payload: agregar `gender` al producto del catálogo (src/app/catalogo-premium/[slug]/productos/page.tsx, page.tsx, p/[id]/page.tsx, marca/[marca]/page.tsx y src/app/api/catalog/[slug]/route.ts donde corresponda) y al tipo CatalogProduct.
- CatalogoGrid (premium): bloque de chips "Género" (Hombre / Mujer / Niños; sin chip Unisex) junto a "¿Qué practicas?", con conteo por chip. Aparece SOLO si algún producto tiene género. Un clic activa, otro desactiva. Combina en AND con los demás filtros. Respeta la regla existente: escribir en el buscador limpia los filtros (incluido género) y tocar un filtro limpia el texto. En vitrina de marca no aplica (igual que deportes).
- src/lib/catalog/useCatalogUrlState.ts: parámetro `genero` (hombre|mujer|ninos) en la URL, replaceState, restauración al volver, valor inexistente se ignora. Mismo patrón que `deporte`.
- La ficha de producto NO cambia.

## 3. Fuera de alcance (no tocar)
POS, tickets, precios, stock, carrito, Carta/food, KDS, métricas, captura de etiquetas, /catalogo estándar, plantillas de otros tenants.

## 4. Base de datos local (incidente previo)
- La base local `activopos` tiene migraciones atrasadas y una marcada fallida: NO la uses y NO corras `prisma migrate deploy`.
- Crea una base temporal `activopos_genero_tmp`, apunta DATABASE_URL a ella SOLO en el comando/entorno de esa tarea (Prisma CLI ignora DB_NAME), sincroniza con `npx prisma db push` ahí, siembra género de prueba en 4–6 productos del tenant 217, valida, y BÓRRALA al terminar.

## 5. Validación (única, sin tests sobre tests)
1. `npx tsc --noEmit` = 0 y `npm run build` = 0 (si el build falla por .next corrupto: `.\r.ps1 build`; jamás `rm -rf .next && npm run build`).
2. Dos capturas 1280 en tenant 217 sobre la base temporal, guardadas en .doc/genero/: (a) formulario de producto con el selector Género, (b) catálogo premium con los chips y un filtro activo mostrando conteos.
3. Si ya existe runner de pruebas unitarias, una prueba mínima de generoCoincide y normalizarGenero. Si no existe, no crees infraestructura.

## 6. Cierre obligatorio (sin excepciones)
- Commits con `git add` de archivos específicos; incluye este archivo .doc/PROMPT_Lote_Genero.md y las capturas.
- git commit con firma: 🤖 Agente: CLI-B | Sprint: genero | Fecha: 2026-12-04
- git push origin feat/genero-producto
- git status limpio y `git log origin/feat/genero-producto -3` mostrando tu hash.
- Si el trabajo se dividió en varios commits, push de todos.

## 7. Reporte final (solo esto)
Hash(es) y rama · lista de archivos tocados · convención de migración usada y el SQL exacto del ALTER · salidas TSC_EXIT y build EXIT · rutas de las 2 capturas · confirmación de que la base temporal fue borrada · confirmación de que no tocaste otra carpeta · cualquier cosa que no pudiste cumplir. NO hagas merge ni deploy.
