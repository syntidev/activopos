-- Fixture del catálogo estándar 360 · fase 3 (pulido) — SOLO negocios ZZ (nunca 33, 55 ni 87).
-- Uso: mysql -uroot -h127.0.0.1 --default-character-set=utf8mb4 <BD> < scripts/seed-catalogo-360-f3-zz.sql
-- Idempotente. Deja dos negocios genéricos con settings.catalogo_v2 = true y tasa manual 100:
--  · 'zzg-f3-marca'  : color propio (morado), logo, portada con texto en los bordes, WhatsApp y fotos mixtas (JPG apaisado,
--                      JPG vertical, PNG transparente y WebP) en Farmacia, Cerveza y Papelería.
--  · 'zzg-f3-simple' : sin portada, sin logo, color por defecto y sin teléfono (cabecera simple; sin avisos internos al cliente).
-- Las imágenes (public/uploads/<id>/zzf3/*) las genera tests/helpers/catalogo-360-f3.ts.
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

DROP TEMPORARY TABLE IF EXISTS zz_f3_prod;
CREATE TEMPORARY TABLE zz_f3_prod (name VARCHAR(120), cat VARCHAR(80), price DECIMAL(10,2), photo VARCHAR(40), stock INT) COLLATE utf8mb4_unicode_ci;
INSERT INTO zz_f3_prod VALUES
  ('ZZF Acetaminofén 500 mg',    'ZZF Farmacia',  2.40, 'pastillas.png',  30),
  ('ZZF Alcohol Isopropílico',   'ZZF Farmacia',  3.10, 'alcohol.jpg',    12),
  ('ZZF Curitas x 20',           'ZZF Farmacia',  1.25, 'curitas.webp',   40),
  ('ZZF Cerveza Polar 355 ml',   'ZZF Cerveza',   1.10, 'cerveza.jpg',    96),
  ('ZZF Cerveza Zulia 355 ml',   'ZZF Cerveza',   1.20, 'zulia.png',      48),
  ('ZZF Cuaderno 100 hojas',     'ZZF Papelería', 2.75, 'cuaderno.jpg',   20),
  ('ZZF Lápiz Mongol',           'ZZF Papelería', 0.35, 'lapiz.png',      200),
  ('ZZF Resma Carta',            'ZZF Papelería', 6.90, NULL,             10),
  ('ZZF Marcador Punta Fina',    'ZZF Papelería', 0.90, 'marcador.webp',  60),
  ('ZZF Carpeta Manila',         'ZZF Papelería', 0.25, 'carpeta.jpg',    150),
  ('ZZF Borrador Nata',          'ZZF Papelería', 0.30, 'borrador.png',   80);

-- ── Negocio con marca ────────────────────────────────────────────────────────────────────────────────────
SET @slug = 'zzg-f3-marca';
INSERT INTO businesses (name, email, catalog_slug, onboarding_completed, settings, updated_at)
SELECT 'ZZ F Bodegón La Marca', 'f3-marca@zzg.test', @slug, 1, '{}', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug = @slug);
SET @b = (SELECT id FROM businesses WHERE catalog_slug = @slug);
UPDATE businesses SET name = 'ZZ F Bodegón La Marca', catalog_title = 'ZZ F Bodegón La Marca', catalog_template = 'generic',
  catalog_plan = 'operacion', catalog_active = 1, active = 1, subscription_active = 1, subscription_expires_at = NULL,
  phone = '04121234567', ticket_prefix = 'ZZF', modules_enabled = 'pos,inventory,caja,pedidos,catalog', theme_color = '#7C3AED',
  city = 'Maracay', state = 'Aragua', catalog_hours = 'Lunes a sábado, 8:00 a 20:00',
  catalog_cover_path = CONCAT('/uploads/', @b, '/zzf3/portada.jpg'), logo_path = CONCAT('/uploads/', @b, '/zzf3/logo.png'),
  settings = JSON_SET(JSON_REMOVE(COALESCE(settings, JSON_OBJECT()), '$.carta_cover_meta'), '$.catalogo_v2', TRUE)
WHERE id = @b;

INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT @b, 'ZZ F Admin Marca', 'f3-marca-admin@zzg.test', '!no-login', 'admin', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE business_id = @b AND role = 'admin');
SET @u = (SELECT id FROM users WHERE business_id = @b AND role = 'admin' ORDER BY id LIMIT 1);

INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
SELECT @b, v.n, v.t, 1, 0, v.o FROM (SELECT 'Efectivo USD' n, 'cash' t, 1 o UNION SELECT 'Pago móvil', 'transfer', 2) v
WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id = @b);
DELETE FROM dollar_rates WHERE business_id = @b;
INSERT INTO dollar_rates (business_id, rate, source, is_active) VALUES (@b, 100, 'manual', 1);

INSERT INTO categories (business_id, name, sort_order, active)
SELECT @b, v.n, v.o, 1 FROM (SELECT 'ZZF Farmacia' n, 1 o UNION SELECT 'ZZF Cerveza', 2 UNION SELECT 'ZZF Papelería', 3) v
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.business_id = @b AND c.name = v.n);
INSERT INTO products (business_id, name, price_per_unit_usd, updated_at)
SELECT @b, z.name, z.price, NOW(3) FROM zz_f3_prod z WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.business_id = @b AND p.name = z.name);
UPDATE products p JOIN zz_f3_prod z ON z.name = p.name JOIN categories c ON c.business_id = p.business_id AND c.name = z.cat
SET p.category_id = c.id, p.sale_mode = 'unit', p.price_per_unit_usd = z.price, p.price_per_kg_usd = NULL, p.has_variants = 0,
    p.active = 1, p.available_in_pos = 1, p.show_in_catalog = 1, p.catalog_visibility = 'visible', p.sold_out_date = NULL,
    p.availability = 'in_stock', p.min_stock = 0, p.is_featured = 0,
    p.images = IF(z.photo IS NULL, NULL, CONCAT('["/uploads/', @b, '/zzf3/', z.photo, '"]'))
WHERE p.business_id = @b;
DELETE FROM inventory_entries WHERE business_id = @b;
INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, entered_at, created_at, created_by)
SELECT @b, p.id, z.stock, 0, 'adjustment', NOW(3), NOW(3), @u FROM products p JOIN zz_f3_prod z ON z.name = p.name WHERE p.business_id = @b;
DELETE oi FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.business_id = @b;
DELETE FROM orders WHERE business_id = @b;
SET @marca = @b;

-- ── Negocio simple (sin portada, sin logo, color por defecto, sin teléfono) ───────────────────────────────────────
SET @slug = 'zzg-f3-simple';
INSERT INTO businesses (name, email, catalog_slug, onboarding_completed, settings, updated_at)
SELECT 'ZZ F Abasto Simple', 'f3-simple@zzg.test', @slug, 1, '{}', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug = @slug);
SET @b = (SELECT id FROM businesses WHERE catalog_slug = @slug);
UPDATE businesses SET name = 'ZZ F Abasto Simple', catalog_title = 'ZZ F Abasto Simple', catalog_template = 'generic',
  catalog_plan = 'operacion', catalog_active = 1, active = 1, subscription_active = 1, subscription_expires_at = NULL,
  phone = NULL, ticket_prefix = 'ZZS', modules_enabled = 'pos,inventory,caja,pedidos,catalog', theme_color = '#2563EB',
  city = 'Valencia', state = 'Carabobo', catalog_hours = 'Todos los días, 7:00 a 19:00',
  catalog_cover_path = NULL, logo_path = NULL,
  settings = JSON_SET(COALESCE(settings, JSON_OBJECT()), '$.catalogo_v2', TRUE)
WHERE id = @b;

INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT @b, 'ZZ F Admin Simple', 'f3-simple-admin@zzg.test', '!no-login', 'admin', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE business_id = @b AND role = 'admin');
SET @u = (SELECT id FROM users WHERE business_id = @b AND role = 'admin' ORDER BY id LIMIT 1);
INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
SELECT @b, 'Efectivo USD', 'cash', 1, 0, 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id = @b);
DELETE FROM dollar_rates WHERE business_id = @b;
INSERT INTO dollar_rates (business_id, rate, source, is_active) VALUES (@b, 100, 'manual', 1);

INSERT INTO categories (business_id, name, sort_order, active)
SELECT @b, v.n, v.o, 1 FROM (SELECT 'ZZF Farmacia' n, 1 o UNION SELECT 'ZZF Cerveza', 2 UNION SELECT 'ZZF Papelería', 3) v
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.business_id = @b AND c.name = v.n);
INSERT INTO products (business_id, name, price_per_unit_usd, updated_at)
SELECT @b, z.name, z.price, NOW(3) FROM zz_f3_prod z WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.business_id = @b AND p.name = z.name);
UPDATE products p JOIN zz_f3_prod z ON z.name = p.name JOIN categories c ON c.business_id = p.business_id AND c.name = z.cat
SET p.category_id = c.id, p.sale_mode = 'unit', p.price_per_unit_usd = z.price, p.price_per_kg_usd = NULL, p.has_variants = 0,
    p.active = 1, p.available_in_pos = 1, p.show_in_catalog = 1, p.catalog_visibility = 'visible', p.sold_out_date = NULL,
    p.availability = 'in_stock', p.min_stock = 0, p.is_featured = 0,
    p.images = IF(z.photo IS NULL, NULL, CONCAT('["/uploads/', @b, '/zzf3/', z.photo, '"]'))
WHERE p.business_id = @b;
DELETE FROM inventory_entries WHERE business_id = @b;
INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, entered_at, created_at, created_by)
SELECT @b, p.id, z.stock, 0, 'adjustment', NOW(3), NOW(3), @u FROM products p JOIN zz_f3_prod z ON z.name = p.name WHERE p.business_id = @b;
DELETE oi FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.business_id = @b;
DELETE FROM orders WHERE business_id = @b;

DROP TEMPORARY TABLE zz_f3_prod;
SELECT CONCAT(@marca, ',', @b) AS negocios;
