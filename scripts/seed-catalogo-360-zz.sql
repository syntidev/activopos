-- Fixture del catálogo estándar 360 (v2) — SOLO el negocio ZZ 'zzg-catalogo-360' (nunca 33, 55 ni 87).
-- Uso: mysql -uroot -h127.0.0.1 --default-character-set=utf8mb4 <BD> < scripts/seed-catalogo-360-zz.sql
-- Idempotente. Deja: catálogo genérico con settings.catalogo_v2 = true, tasa manual 100, 4 categorías, venta por peso,
-- agotado, sin foto, con tallas, "bajo pedido", horario por día (abierto todo el día) y ventas pagadas de los últimos días
-- para "Los más pedidos". Las fotos (public/uploads/<id>/zzg/*.webp) las genera tests/helpers/catalogo-360.ts.
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET @slug = 'zzg-catalogo-360';

INSERT INTO businesses (name, email, catalog_slug, onboarding_completed, settings, updated_at)
SELECT 'ZZ G Variedades 360', 'catalogo-360@zzg.test', @slug, 1, '{}', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug = @slug);
SET @b = (SELECT id FROM businesses WHERE catalog_slug = @slug);
UPDATE businesses SET name = 'ZZ G Variedades 360', catalog_title = 'ZZ G Variedades 360', catalog_template = 'generic',
  catalog_plan = 'operacion', catalog_active = 1, active = 1, subscription_active = 1, subscription_expires_at = NULL,
  phone = '04121234567', ticket_prefix = 'ZZV', modules_enabled = 'pos,inventory,caja,pedidos,catalog', theme_color = '#16A34A',
  city = 'Valencia', state = 'Carabobo', catalog_hours = 'Lunes a domingo, 24 horas',
  catalog_cover_path = CONCAT('/uploads/', @b, '/zzg/portada.webp'), logo_path = NULL,
  settings = JSON_SET(COALESCE(settings, JSON_OBJECT()), '$.catalogo_v2', TRUE,
    '$.carta_hours', JSON_OBJECT('lun', JSON_ARRAY(JSON_ARRAY('00:00','23:59')), 'mar', JSON_ARRAY(JSON_ARRAY('00:00','23:59')),
      'mie', JSON_ARRAY(JSON_ARRAY('00:00','23:59')), 'jue', JSON_ARRAY(JSON_ARRAY('00:00','23:59')), 'vie', JSON_ARRAY(JSON_ARRAY('00:00','23:59')),
      'sab', JSON_ARRAY(JSON_ARRAY('00:00','23:59')), 'dom', JSON_ARRAY(JSON_ARRAY('00:00','23:59'))),
    '$.delivery', JSON_OBJECT('delivery_enabled', TRUE, 'delivery_fee_default', 2, 'delivery_zones', JSON_ARRAY()))
WHERE id = @b;

INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT @b, 'ZZ G Admin 360', 'catalogo-360-admin@zzg.test', '!no-login', 'admin', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE business_id = @b AND role = 'admin');
SET @u = (SELECT id FROM users WHERE business_id = @b AND role = 'admin' ORDER BY id LIMIT 1);

INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
SELECT @b, v.n, v.t, 1, 0, v.o FROM (SELECT 'Efectivo USD' n, 'cash' t, 1 o UNION SELECT 'Pago móvil', 'transfer', 2) v
WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id = @b);

DELETE FROM dollar_rates WHERE business_id = @b;
INSERT INTO dollar_rates (business_id, rate, source, is_active) VALUES (@b, 100, 'manual', 1);

INSERT INTO categories (business_id, name, sort_order, active)
SELECT @b, v.n, v.o, 1 FROM (SELECT 'ZZG Víveres' n, 1 o UNION SELECT 'ZZG Charcutería', 2 UNION SELECT 'ZZG Bebidas', 3 UNION SELECT 'ZZG Hogar', 4) v
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.business_id = @b AND c.name = v.n);

DROP TEMPORARY TABLE IF EXISTS zz_prod;
CREATE TEMPORARY TABLE zz_prod (name VARCHAR(120), cat VARCHAR(80), price DECIMAL(10,2), mode VARCHAR(10), photo VARCHAR(40), stock DECIMAL(10,3), vis VARCHAR(12), variants INT) COLLATE utf8mb4_unicode_ci;
INSERT INTO zz_prod VALUES
  ('ZZG Arroz Primor 1 kg',        'ZZG Víveres',     1.80, 'unit',   'arroz',     40, 'visible', 0),
  ('ZZG Harina PAN 1 kg',          'ZZG Víveres',     1.50, 'unit',   'harina',     0, 'visible', 0),
  ('ZZG Pasta Larga Capri 500 g',  'ZZG Víveres',     1.20, 'unit',   'pasta',     30, 'visible', 0),
  ('ZZG Aceite Vatel 1 L',         'ZZG Víveres',     4.25, 'unit',   NULL,        12, 'visible', 0),
  ('ZZG Queso Blanco Duro',        'ZZG Charcutería', 6.00, 'weight', 'queso',     10, 'visible', 0),
  ('ZZG Jamón de Pierna',          'ZZG Charcutería', 9.50, 'weight', 'jamon',      4, 'visible', 0),
  ('ZZG Torta Tres Leches',        'ZZG Charcutería', 0.00, 'unit',   'torta',      5, 'on_request', 0),
  ('ZZG Refresco Cola 2 L',        'ZZG Bebidas',     2.10, 'unit',   'refresco',  24, 'visible', 0),
  ('ZZG Agua Mineral 1,5 L',       'ZZG Bebidas',     0.90, 'unit',   'agua',      48, 'visible', 0),
  ('ZZG Jugo de Naranja 1 L',      'ZZG Bebidas',     2.75, 'unit',   NULL,         3, 'visible', 0),
  ('ZZG Detergente en Polvo 1 kg', 'ZZG Hogar',       3.40, 'unit',   'detergente', 15, 'visible', 0),
  ('ZZG Franela Algodón',          'ZZG Hogar',       7.00, 'unit',   'franela',    0, 'visible', 1);

INSERT INTO products (business_id, name, price_per_unit_usd, updated_at)
SELECT @b, z.name, z.price, NOW(3) FROM zz_prod z WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.business_id = @b AND p.name = z.name);

UPDATE products p JOIN zz_prod z ON z.name = p.name
  JOIN categories c ON c.business_id = p.business_id AND c.name = z.cat
SET p.category_id = c.id, p.sale_mode = z.mode,
    p.price_per_unit_usd = IF(z.mode = 'weight', NULL, NULLIF(z.price, 0)),
    p.price_per_kg_usd = IF(z.mode = 'weight', z.price, NULL),
    p.has_variants = z.variants, p.active = 1, p.available_in_pos = 1, p.show_in_catalog = 1, p.catalog_visibility = z.vis,
    p.sold_out_date = NULL, p.availability = 'in_stock', p.min_stock = IF(z.name = 'ZZG Jugo de Naranja 1 L', 5, 0), p.is_featured = 0,
    p.images = IF(z.photo IS NULL, NULL, CONCAT('["/uploads/', @b, '/zzg/', z.photo, '.webp"]'))
WHERE p.business_id = @b;

-- Ficha (fase 2): galería de 3 fotos y descripción en el queso; descripción en la franela (variantes).
UPDATE products SET images = CONCAT('["/uploads/', @b, '/zzg/queso.webp","/uploads/', @b, '/zzg/queso2.webp","/uploads/', @b, '/zzg/queso3.webp"]'),
  description = 'Queso blanco duro llanero, salado y firme. Se corta al momento: pide el peso que necesites.'
WHERE business_id = @b AND name = 'ZZG Queso Blanco Duro';
UPDATE products SET description = 'Franela 100 % algodón peinado. Tallas S, M y L.'
WHERE business_id = @b AND name = 'ZZG Franela Algodón';

-- Existencias base: se borran reservas y ventas de corridas anteriores.
DELETE FROM inventory_entries WHERE business_id = @b;
INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, entered_at, created_at, created_by)
SELECT @b, p.id, z.stock, 0, 'adjustment', NOW(3), NOW(3), @u FROM products p JOIN zz_prod z ON z.name = p.name
WHERE p.business_id = @b AND z.stock > 0;

-- Franela con tallas: S agotada, M y L disponibles.
SET @f = (SELECT id FROM products WHERE business_id = @b AND name = 'ZZG Franela Algodón');
INSERT INTO product_variants (product_id, tipo, valor, sort_order)
SELECT @f, 'talla', v.t, v.o FROM (SELECT 'S' t, 1 o UNION SELECT 'M', 2 UNION SELECT 'L', 3) v
WHERE NOT EXISTS (SELECT 1 FROM product_variants x WHERE x.product_id = @f AND x.valor = v.t);
UPDATE product_variants SET stock = CASE valor WHEN 'S' THEN 0 WHEN 'M' THEN 5 ELSE 8 END, is_active = 1 WHERE product_id = @f;

-- Pedidos de corridas anteriores (topes por teléfono) y ventas: se rehacen.
DELETE oi FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.business_id = @b;
DELETE FROM orders WHERE business_id = @b;
DELETE si FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.business_id = @b;
DELETE FROM sales WHERE business_id = @b;

-- Ventas pagadas de los últimos días ("Los más pedidos" = ventas netas de 30 días): refresco > agua > queso > arroz.
DROP TEMPORARY TABLE IF EXISTS zz_venta;
CREATE TEMPORARY TABLE zz_venta (n INT, name VARCHAR(120), qty DECIMAL(10,3), dias INT) COLLATE utf8mb4_unicode_ci;
INSERT INTO zz_venta VALUES (1, 'ZZG Refresco Cola 2 L', 30, 2), (2, 'ZZG Agua Mineral 1,5 L', 20, 3), (3, 'ZZG Queso Blanco Duro', 12.5, 4),
  (4, 'ZZG Arroz Primor 1 kg', 10, 5), (5, 'ZZG Pasta Larga Capri 500 g', 2, 40);
INSERT INTO sales (business_id, cashier_id, ticket_number, status, origin, total_usd, total_bs, rate_used, sold_at, updated_at)
SELECT @b, @u, CONCAT('ZZV-S', v.n), 'paid', 'pos', 0, 0, 100, NOW(3) - INTERVAL v.dias DAY, NOW(3) FROM zz_venta v;
INSERT INTO sale_items (sale_id, product_id, product_name, sale_mode, unit_label, quantity, price_per_unit_usd, subtotal_usd, subtotal_bs, rate_used)
SELECT s.id, p.id, p.name, p.sale_mode, IF(p.sale_mode = 'weight', 'kg', 'und'), v.qty,
  COALESCE(p.price_per_unit_usd, p.price_per_kg_usd), ROUND(v.qty * COALESCE(p.price_per_unit_usd, p.price_per_kg_usd), 2),
  ROUND(v.qty * COALESCE(p.price_per_unit_usd, p.price_per_kg_usd) * 100, 2), 100
FROM zz_venta v JOIN sales s ON s.business_id = @b AND s.ticket_number = CONCAT('ZZV-S', v.n)
JOIN products p ON p.business_id = @b AND p.name = v.name;
UPDATE sales s SET total_usd = (SELECT SUM(subtotal_usd) FROM sale_items WHERE sale_id = s.id), total_bs = (SELECT SUM(subtotal_bs) FROM sale_items WHERE sale_id = s.id)
WHERE s.business_id = @b;

DROP TEMPORARY TABLE zz_prod;
DROP TEMPORARY TABLE zz_venta;
SELECT @b AS business_id;
