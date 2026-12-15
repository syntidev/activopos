-- Fixture de las 5 fallas P1 del catálogo estándar (catalog_template = 'generic') — SOLO el negocio ZZ 'zzp1-generico-verdad'
-- (nunca 33, 55 ni 87). Uso: mysql -uroot -h127.0.0.1 --default-character-set=utf8mb4 <BD> < scripts/seed-catalogo-generico-p1-zz.sql
-- Idempotente: deja precios, existencias y horario (sin horario) en su estado base.
-- 5 destacados (grilla a 1280 sin huérfano), 1 producto por peso SOLO con price_per_kg_usd, tasa manual 100.
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET @slug = 'zzp1-generico-verdad';

INSERT INTO businesses (name, email, catalog_slug, onboarding_completed, settings, updated_at)
SELECT 'ZZ P1 Generico Verdad', 'generico-p1@zzd.test', @slug, 1, '{}', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug = @slug);
SET @b = (SELECT id FROM businesses WHERE catalog_slug = @slug);
UPDATE businesses SET name = 'ZZ P1 Generico Verdad', catalog_title = 'ZZ P1 Generico Verdad', catalog_template = 'generic',
  catalog_plan = 'operacion', catalog_active = 1, active = 1, subscription_active = 1, subscription_expires_at = NULL,
  phone = '04121234567', ticket_prefix = 'ZZP', modules_enabled = 'pos,inventory,caja,pedidos,catalog',
  catalog_hours = NULL, settings = '{}' WHERE id = @b;

INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT @b, 'ZZ P1 Admin', 'generico-p1-admin@zzd.test', '!no-login', 'admin', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE business_id = @b AND role = 'admin');
SET @u = (SELECT id FROM users WHERE business_id = @b AND role = 'admin' ORDER BY id LIMIT 1);

INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
SELECT @b, v.n, v.t, 1, 0, v.o FROM (SELECT 'Efectivo USD' n, 'cash' t, 1 o UNION SELECT 'Pago móvil', 'transfer', 2) v
WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id = @b);

DELETE FROM dollar_rates WHERE business_id = @b;
INSERT INTO dollar_rates (business_id, rate, source, is_active) VALUES (@b, 100, 'manual', 1);

INSERT INTO categories (business_id, name, sort_order, active)
SELECT @b, v.n, v.o, 1 FROM (SELECT 'ZZP Variedad' n, 1 o UNION SELECT 'ZZP Charcuteria', 2) v
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.business_id = @b AND c.name = v.n);

DROP TEMPORARY TABLE IF EXISTS zzp_prod;
CREATE TEMPORARY TABLE zzp_prod (name VARCHAR(120), cat VARCHAR(80), unit_price DECIMAL(10,2), kg_price DECIMAL(10,2), mode VARCHAR(10), featured INT, stock INT) COLLATE utf8mb4_unicode_ci;
INSERT INTO zzp_prod VALUES
  ('ZZP Destacado Uno',    'ZZP Variedad',    12.50, NULL, 'unit',   1, 20),
  ('ZZP Destacado Dos',    'ZZP Variedad',    20.00, NULL, 'unit',   1, 20),
  ('ZZP Destacado Tres',   'ZZP Variedad',    30.00, NULL, 'unit',   1, 20),
  ('ZZP Destacado Cuatro', 'ZZP Variedad',    40.00, NULL, 'unit',   1, 20),
  ('ZZP Destacado Cinco',  'ZZP Variedad',    50.00, NULL, 'unit',   1, 20),
  ('ZZP Queso Blanco',     'ZZP Charcuteria', NULL,   8.00, 'weight', 0, 20),
  ('ZZP Jamon Ahumado',    'ZZP Charcuteria', NULL,  11.00, 'weight', 0, 20),
  ('ZZP Galleta Unidad',   'ZZP Charcuteria',  1.25, NULL, 'unit',   0, 20);

INSERT INTO products (business_id, name, price_per_unit_usd, updated_at)
SELECT @b, z.name, z.unit_price, NOW(3) FROM zzp_prod z WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.business_id = @b AND p.name = z.name);

UPDATE products p JOIN zzp_prod z ON z.name = p.name
  JOIN categories c ON c.business_id = p.business_id AND c.name = z.cat
SET p.category_id = c.id, p.price_per_unit_usd = z.unit_price, p.price_per_kg_usd = z.kg_price, p.sale_mode = z.mode,
    p.base_unit_label = IF(z.mode = 'weight', 'kg', 'und'), p.is_featured = z.featured, p.has_variants = 0,
    p.active = 1, p.available_in_pos = 1, p.show_in_catalog = 1, p.catalog_visibility = 'visible', p.sold_out_date = NULL,
    p.images = '["/activopos-logo-icon.svg"]'
WHERE p.business_id = @b;

DELETE FROM inventory_entries WHERE business_id = @b;
INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, entered_at, created_at, created_by)
SELECT @b, p.id, z.stock, 0, 'adjustment', NOW(3), NOW(3), @u FROM products p JOIN zzp_prod z ON z.name = p.name
WHERE p.business_id = @b AND z.stock > 0;

DROP TEMPORARY TABLE zzp_prod;
