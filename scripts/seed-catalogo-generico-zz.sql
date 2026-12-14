-- Fixture del catálogo estándar (catalog_template = 'generic') — SOLO el negocio ZZ 'zzd-catalogo-generico' (nunca 33, 55 ni 87).
-- Uso: mysql -uroot -h127.0.0.1 --default-character-set=utf8mb4 <BD> < scripts/seed-catalogo-generico-zz.sql
-- Idempotente: crea lo que falta y deja precios, existencias y tallas en su estado base.
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET @slug = 'zzd-catalogo-generico';

INSERT INTO businesses (name, email, catalog_slug, onboarding_completed, settings, updated_at)
SELECT 'ZZ D Catalogo Generico', 'catalogo-generico@zzd.test', @slug, 1, '{}', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug = @slug);
SET @b = (SELECT id FROM businesses WHERE catalog_slug = @slug);
UPDATE businesses SET name = 'ZZ D Catalogo Generico', catalog_title = 'ZZ D Catalogo Generico', catalog_template = 'generic',
  catalog_plan = 'operacion', catalog_active = 1, active = 1, subscription_active = 1, subscription_expires_at = NULL,
  phone = '04121234567', ticket_prefix = 'ZZG', modules_enabled = 'pos,inventory,caja,pedidos,catalog' WHERE id = @b;

INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT @b, 'ZZ D Admin Catalogo', 'catalogo-generico-admin@zzd.test', '!no-login', 'admin', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE business_id = @b AND role = 'admin');
SET @u = (SELECT id FROM users WHERE business_id = @b AND role = 'admin' ORDER BY id LIMIT 1);

INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
SELECT @b, v.n, v.t, 1, 0, v.o FROM (SELECT 'Efectivo USD' n, 'cash' t, 1 o UNION SELECT 'Pago móvil', 'transfer', 2) v
WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id = @b);

-- Tasa manual del negocio: los Bs de las pruebas no dependen de la BCV del día.
DELETE FROM dollar_rates WHERE business_id = @b;
INSERT INTO dollar_rates (business_id, rate, source, is_active) VALUES (@b, 100, 'manual', 1);

-- 3 categorías con productos y 1 vacía
INSERT INTO categories (business_id, name, sort_order, active)
SELECT @b, v.n, v.o, 1 FROM (SELECT 'ZZD Calzado' n, 1 o UNION SELECT 'ZZD Ropa', 2 UNION SELECT 'ZZD Accesorios', 3 UNION SELECT 'ZZD Vacia', 4) v
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.business_id = @b AND c.name = v.n);

DROP TEMPORARY TABLE IF EXISTS zz_prod;
CREATE TEMPORARY TABLE zz_prod (name VARCHAR(120), cat VARCHAR(80), price DECIMAL(10,2), photo INT, stock INT, variants INT) COLLATE utf8mb4_unicode_ci;
INSERT INTO zz_prod VALUES
  ('ZZD Zapato Trote',     'ZZD Calzado',    40.00, 1, 20, 0),
  ('ZZD Sandalia Playa',   'ZZD Calzado',    15.00, 0, 20, 0),
  ('ZZD Bota Montaña',     'ZZD Calzado',    55.00, 1,  0, 0),
  ('ZZD Media Deportiva',  'ZZD Calzado',     3.50, 1, 20, 0),
  ('ZZD Franela Dry',      'ZZD Ropa',       12.50, 1,  0, 1),
  ('ZZD Short Running',    'ZZD Ropa',       18.00, 1, 20, 0),
  ('ZZD Chaqueta Lluvia',  'ZZD Ropa',       30.00, 1, 20, 0),
  ('ZZD Gorra Clasica',    'ZZD Ropa',        9.00, 1, 20, 0),
  ('ZZD Termo Acero',      'ZZD Accesorios', 14.25, 1, 20, 0),
  ('ZZD Bolso Gym',        'ZZD Accesorios', 22.00, 1, 20, 0),
  ('ZZD Reloj Basico',     'ZZD Accesorios', 25.00, 0, 20, 0),
  ('ZZD Llavero',          'ZZD Accesorios',  2.00, 1, 20, 0);

INSERT INTO products (business_id, name, price_per_unit_usd, updated_at)
SELECT @b, z.name, z.price, NOW(3) FROM zz_prod z WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.business_id = @b AND p.name = z.name);

UPDATE products p JOIN zz_prod z ON z.name = p.name
  JOIN categories c ON c.business_id = p.business_id AND c.name = z.cat
SET p.category_id = c.id, p.price_per_unit_usd = z.price, p.has_variants = z.variants, p.active = 1, p.available_in_pos = 1,
    p.show_in_catalog = 1, p.catalog_visibility = 'visible', p.sold_out_date = NULL,
    p.images = IF(z.photo = 1, '["/activopos-logo-icon.svg"]', NULL)
WHERE p.business_id = @b;

-- Existencias en estado base (se borran reservas y ventas de corridas anteriores)
DELETE FROM inventory_entries WHERE business_id = @b;
INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, entered_at, created_at, created_by)
SELECT @b, p.id, z.stock, 0, 'adjustment', NOW(3), NOW(3), @u FROM products p JOIN zz_prod z ON z.name = p.name
WHERE p.business_id = @b AND z.stock > 0;

-- Tallas de la franela: S agotada, M y L disponibles
SET @f = (SELECT id FROM products WHERE business_id = @b AND name = 'ZZD Franela Dry');
INSERT INTO product_variants (product_id, tipo, valor, sort_order)
SELECT @f, 'talla', v.t, v.o FROM (SELECT 'S' t, 1 o UNION SELECT 'M', 2 UNION SELECT 'L', 3) v
WHERE NOT EXISTS (SELECT 1 FROM product_variants x WHERE x.product_id = @f AND x.valor = v.t);
UPDATE product_variants SET stock = CASE valor WHEN 'S' THEN 0 WHEN 'M' THEN 5 ELSE 8 END, is_active = 1 WHERE product_id = @f;

DROP TEMPORARY TABLE zz_prod;
