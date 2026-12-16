-- Fixture del catálogo estándar 360 · fase 4 (impeccable) — SOLO negocio ZZ (nunca 33, 55 ni 87).
-- Uso: mysql -uroot -h127.0.0.1 --default-character-set=utf8mb4 <BD> < scripts/seed-catalogo-360-f4-zz.sql
-- Idempotente. Reproduce lo que Carlos vio en multi-demo (iPhone, 2026-12-16): nombre largo en el encabezado, 6 categorías
-- (los chips no caben a 390 px), Farmacia con fotos de producto sobre fondo gris, un producto por peso, uno agotado, nombres
-- largos y portada propia. 'zzg-f4-multi': settings.catalogo_v2 = true, tasa manual 939,754 (Bs. con miles, como producción).
-- Las imágenes (public/uploads/<id>/zzf4/*) las genera tests/helpers/catalogo-360-f4.ts.
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

DROP TEMPORARY TABLE IF EXISTS zz_f4_prod;
CREATE TEMPORARY TABLE zz_f4_prod (name VARCHAR(120), cat VARCHAR(80), price DECIMAL(10,2), photo VARCHAR(40), stock INT, modo VARCHAR(10)) COLLATE utf8mb4_unicode_ci;
INSERT INTO zz_f4_prod VALUES
  ('ZZ4 Acetaminofén 500mg',          'ZZ4 Farmacia',   3.50, 'gris-caja.jpg',   30, 'unit'),
  ('ZZ4 Ibuprofeno 400mg x 10',       'ZZ4 Farmacia',   2.80, 'gris-blister.jpg', 25, 'unit'),
  ('ZZ4 Alcohol Isopropílico 250 ml', 'ZZ4 Farmacia',   1.95, 'gris-frasco.jpg', 12, 'unit'),
  ('ZZ4 Curitas x 20',                'ZZ4 Farmacia',   1.25, 'curitas.png',     40, 'unit'),
  ('ZZ4 Arroz Mary 1 kg',             'ZZ4 Víveres',    1.60, 'arroz.jpg',       50, 'unit'),
  ('ZZ4 Queso blanco duro',           'ZZ4 Víveres',    6.00, 'queso.jpg',       20, 'weight'),
  ('ZZ4 Harina PAN 1 kg',             'ZZ4 Víveres',    1.40, 'harina.jpg',       0, 'unit'),
  ('ZZ4 Refresco 2 L',                'ZZ4 Bebidas',    2.30, 'refresco.jpg',    48, 'unit'),
  ('ZZ4 Agua mineral 1,5 L',          'ZZ4 Bebidas',    0.90, NULL,              60, 'unit'),
  ('ZZ4 Martillo de uña 16 oz',       'ZZ4 Ferretería', 7.50, 'martillo.jpg',    10, 'unit'),
  ('ZZ4 Cinta métrica 5 m',           'ZZ4 Ferretería', 4.20, 'gris-cinta.jpg',  14, 'unit'),
  ('ZZ4 Tornillos drywall x 100',     'ZZ4 Ferretería', 3.10, NULL,              30, 'unit'),
  ('ZZ4 Cuaderno 100 hojas',          'ZZ4 Papelería',  2.75, 'cuaderno.jpg',    20, 'unit'),
  ('ZZ4 Lápiz Mongol',                'ZZ4 Papelería',  0.35, 'lapiz.png',      200, 'unit'),
  ('ZZ4 Resma carta 500 hojas',       'ZZ4 Papelería',  6.90, NULL,              10, 'unit'),
  ('ZZ4 Detergente en polvo 1 kg',    'ZZ4 Limpieza',   3.40, 'detergente.jpg',  18, 'unit'),
  ('ZZ4 Cloro 1 L',                   'ZZ4 Limpieza',   1.10, NULL,              24, 'unit');

SET @slug = 'zzg-f4-multi';
INSERT INTO businesses (name, email, catalog_slug, onboarding_completed, settings, updated_at)
SELECT 'ZZ Abasto Multi Demo', 'f4-multi@zzg.test', @slug, 1, '{}', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug = @slug);
SET @b = (SELECT id FROM businesses WHERE catalog_slug = @slug);
UPDATE businesses SET name = 'ZZ Abasto Multi Demo', catalog_title = 'ZZ Abasto Multi Demo', catalog_template = 'generic',
  catalog_plan = 'operacion', catalog_active = 1, active = 1, subscription_active = 1, subscription_expires_at = NULL,
  phone = '04141234567', ticket_prefix = 'ZZ4', modules_enabled = 'pos,inventory,caja,pedidos,catalog', theme_color = '#0F766E',
  city = 'Caracas', state = 'Distrito Capital', catalog_hours = 'Lunes a sábado, 8:00 a 20:00',
  catalog_cover_path = CONCAT('/uploads/', @b, '/zzf4/portada.jpg'), logo_path = NULL,
  settings = JSON_SET(JSON_REMOVE(COALESCE(settings, JSON_OBJECT()), '$.carta_cover_meta'), '$.catalogo_v2', TRUE)
WHERE id = @b;

INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT @b, 'ZZ4 Admin Multi', 'f4-multi-admin@zzg.test', '!no-login', 'admin', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE business_id = @b AND role = 'admin');
SET @u = (SELECT id FROM users WHERE business_id = @b AND role = 'admin' ORDER BY id LIMIT 1);

INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
SELECT @b, v.n, v.t, 1, 0, v.o FROM (SELECT 'Efectivo USD' n, 'cash' t, 1 o UNION SELECT 'Pago móvil', 'transfer', 2) v
WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id = @b);
DELETE FROM dollar_rates WHERE business_id = @b;
INSERT INTO dollar_rates (business_id, rate, source, is_active) VALUES (@b, 939.754, 'manual', 1);

INSERT INTO categories (business_id, name, sort_order, active)
SELECT @b, v.n, v.o, 1 FROM (SELECT 'ZZ4 Farmacia' n, 1 o UNION SELECT 'ZZ4 Víveres', 2 UNION SELECT 'ZZ4 Bebidas', 3
  UNION SELECT 'ZZ4 Ferretería', 4 UNION SELECT 'ZZ4 Papelería', 5 UNION SELECT 'ZZ4 Limpieza', 6) v
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.business_id = @b AND c.name = v.n);
INSERT INTO products (business_id, name, price_per_unit_usd, updated_at)
SELECT @b, z.name, z.price, NOW(3) FROM zz_f4_prod z WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.business_id = @b AND p.name = z.name);
UPDATE products p JOIN zz_f4_prod z ON z.name = p.name JOIN categories c ON c.business_id = p.business_id AND c.name = z.cat
SET p.category_id = c.id, p.sale_mode = z.modo,
    p.price_per_unit_usd = IF(z.modo = 'weight', NULL, z.price), p.price_per_kg_usd = IF(z.modo = 'weight', z.price, NULL),
    p.has_variants = 0, p.active = 1, p.available_in_pos = 1, p.show_in_catalog = 1, p.catalog_visibility = 'visible',
    p.sold_out_date = NULL, p.availability = 'in_stock', p.min_stock = 0, p.is_featured = 0,
    p.images = IF(z.photo IS NULL, NULL, CONCAT('["/uploads/', @b, '/zzf4/', z.photo, '"]'))
WHERE p.business_id = @b;
DELETE FROM inventory_entries WHERE business_id = @b;
INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, entered_at, created_at, created_by)
SELECT @b, p.id, z.stock, 0, 'adjustment', NOW(3), NOW(3), @u FROM products p JOIN zz_f4_prod z ON z.name = p.name
WHERE p.business_id = @b AND z.stock > 0;
DELETE oi FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.business_id = @b;
DELETE FROM orders WHERE business_id = @b;

DROP TEMPORARY TABLE zz_f4_prod;
SELECT @b AS negocio;
