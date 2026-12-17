-- Fixture de las capturas de la landing (feat/landing-novedades) — SOLO bases desechables (*_tmp) y negocios con slug 'zzl-*'.
-- Uso: mysql -uroot -h127.0.0.1 --default-character-set=utf8mb4 <BD_tmp> < scripts/seed-landing-novedades-zz.sql
-- Lo corre tests/landing-novedades-capturas.spec.ts (que además genera las fotos ficticias en public/uploads/<id>/zzl/).
-- Dos negocios de demostración con nombres inventados (ningún cliente real):
--   zzl-cafe   "Café La Ceiba"       → Modo Caja, Modo mesero, Antonio (rituales), Opinión del cliente, plantilla Carta.
--   zzl-tienda "Ruta Andina Sport"   → POS clásico con descuento por divisa y pago mixto, plantillas Premium y Clásica.
-- Idempotente: borra lo transaccional de esos dos negocios y lo rehace.
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ═════════════════════════════ CAFÉ ═════════════════════════════
SET @slug = 'zzl-cafe';
INSERT INTO businesses (name, email, catalog_slug, onboarding_completed, settings, updated_at)
SELECT 'Café La Ceiba', 'cafe@zzl.test', @slug, 1, '{}', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug = @slug);
SET @b = (SELECT id FROM businesses WHERE catalog_slug = @slug);

INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT @b, 'María Fernanda', 'cafe-admin@zzl.test', '!no-login', 'admin', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'cafe-admin@zzl.test');
INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT @b, 'Luis', 'cafe-mesero@zzl.test', '!no-login', 'mesero', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'cafe-mesero@zzl.test');
SET @u = (SELECT id FROM users WHERE email = 'cafe-admin@zzl.test');

-- Limpieza transaccional (orden por FK).
DELETE FROM customer_feedback WHERE business_id = @b;
DELETE FROM servicio_checks WHERE business_id = @b;
DELETE FROM servicio_rituales WHERE business_id = @b;
DELETE sp FROM sale_payments sp JOIN sales s ON s.id = sp.sale_id WHERE s.business_id = @b;
DELETE si FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.business_id = @b;
DELETE FROM sales WHERE business_id = @b;
DELETE oi FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.business_id = @b;
DELETE FROM orders WHERE business_id = @b;
DELETE FROM cash_movements WHERE business_id = @b;
DELETE FROM cash_registers WHERE business_id = @b;
DELETE FROM activity_logs WHERE business_id = @b;
DELETE FROM notifications WHERE business_id = @b;
DELETE FROM inventory_entries WHERE business_id = @b;
DELETE pv FROM product_variants pv JOIN products p ON p.id = pv.product_id WHERE p.business_id = @b;
DELETE FROM products WHERE business_id = @b;
DELETE FROM categories WHERE business_id = @b;
DELETE FROM payment_methods WHERE business_id = @b;
DELETE FROM dollar_rates WHERE business_id = @b;

UPDATE businesses SET name = 'Café La Ceiba', catalog_title = 'Café La Ceiba', catalog_template = 'carta',
  catalog_plan = 'operacion', catalog_active = 1, active = 1, subscription_active = 1, subscription_expires_at = NULL,
  phone = '04141234567', whatsapp = '584141234567', ticket_prefix = 'LCB', city = 'Mérida', state = 'Mérida',
  modules_enabled = 'pos,inventory,caja,pedidos,catalog,finanzas,reportes,kds', restaurante_enabled = 0, addons = '',
  segment = 'restaurante', theme_color = '#9A3412', catalog_desc = 'Café de especialidad, desayunos criollos y dulces de la casa.',
  catalog_cover_path = CONCAT('/uploads/', @b, '/zzl/portada-cafe.webp'), logo_path = NULL,
  settings = JSON_OBJECT(
    'pos_modo_cuentas', TRUE, 'pos_modo_mesero', TRUE,
    'servicio_tips', JSON_OBJECT('activo', TRUE, 'chequeo_min', 5, 'quieta_min', 25, 'max_por_cuenta', 5, 'usuarios_off', JSON_ARRAY(), 'tipos_categoria', JSON_OBJECT()),
    'opinion', JSON_OBJECT('activo', TRUE, 'qr_ticket', TRUE, 'google_url', 'https://g.page/r/demo-cafe-la-ceiba/review'),
    'carta_style', 'casual', 'carta_paused', FALSE,
    'carta_hours', JSON_OBJECT('lun', JSON_ARRAY(JSON_ARRAY('00:00','23:59')), 'mar', JSON_ARRAY(JSON_ARRAY('00:00','23:59')),
      'mie', JSON_ARRAY(JSON_ARRAY('00:00','23:59')), 'jue', JSON_ARRAY(JSON_ARRAY('00:00','23:59')), 'vie', JSON_ARRAY(JSON_ARRAY('00:00','23:59')),
      'sab', JSON_ARRAY(JSON_ARRAY('00:00','23:59')), 'dom', JSON_ARRAY(JSON_ARRAY('00:00','23:59'))),
    'cobro_precios', JSON_OBJECT('catalog_price_display', 'usd_total_bs')
  )
WHERE id = @b;

INSERT INTO payment_methods (business_id, name, type, currency, is_active, is_financing, sort_order) VALUES
  (@b, 'Efectivo USD', 'cash', 'USD', 1, 0, 1), (@b, 'Pago Móvil', 'transfer', 'VES', 1, 0, 2), (@b, 'Zelle', 'zelle', 'USD', 1, 0, 3);

INSERT INTO categories (business_id, name, sort_order, active, requires_preparation) VALUES
  (@b, 'Cafés', 1, 1, 0), (@b, 'Desayunos', 2, 1, 1), (@b, 'Sándwiches', 3, 1, 1), (@b, 'Postres', 4, 1, 0), (@b, 'Bebidas frías', 5, 1, 0);

DROP TEMPORARY TABLE IF EXISTS zz_prod;
CREATE TEMPORARY TABLE zz_prod (name VARCHAR(120), cat VARCHAR(80), price DECIMAL(10,2), photo VARCHAR(40), descr VARCHAR(200), featured INT) COLLATE utf8mb4_unicode_ci;
INSERT INTO zz_prod VALUES
  ('Marrón grande',            'Cafés',         2.50, 'cafe',       'Café de altura con leche espumada.', 1),
  ('Guayoyo',                  'Cafés',         1.50, 'cafe',       'Colado suave, como en casa.', 0),
  ('Capuchino',                'Cafés',         3.00, 'capuchino',  'Doble espresso, leche y canela.', 0),
  ('Arepa reina pepiada',      'Desayunos',     5.00, 'arepa',      'Pollo, aguacate y mayonesa casera.', 1),
  ('Cachapa con queso de mano','Desayunos',     7.00, 'cachapa',    'Maíz tierno y queso de mano fresco.', 1),
  ('Empanada de carne mechada','Desayunos',     2.50, 'empanada',   'Recién frita, con salsa de ajo.', 0),
  ('Pastelito andino',         'Desayunos',     2.00, 'empanada',   'Masa crujiente rellena de queso.', 0),
  ('Club house',               'Sándwiches',    8.00, 'sandwich',   'Pollo, tocineta, huevo y papas.', 0),
  ('Croissant jamón y queso',  'Sándwiches',    4.50, 'croissant',  'Mantequilla de verdad, horneado aquí.', 0),
  ('Quesillo',                 'Postres',       3.00, 'quesillo',   'Receta de la abuela, bien cremoso.', 1),
  ('Torta tres leches',        'Postres',       3.50, 'torta',      'Húmeda, con merengue tostado.', 0),
  ('Jugo de parchita',         'Bebidas frías', 2.50, 'jugo',       'Natural, recién hecho.', 0),
  ('Papelón con limón',        'Bebidas frías', 2.00, 'papelon',    'Bien frío.', 0);

INSERT INTO products (business_id, name, price_per_unit_usd, cost_per_unit_usd, updated_at)
SELECT @b, z.name, z.price, ROUND(z.price * 0.38, 2), NOW(3) FROM zz_prod z;
UPDATE products p JOIN zz_prod z ON z.name = p.name JOIN categories c ON c.business_id = p.business_id AND c.name = z.cat
SET p.category_id = c.id, p.sale_mode = 'unit', p.active = 1, p.available_in_pos = 1, p.show_in_catalog = 1, p.catalog_visibility = 'visible',
    p.availability = 'in_stock', p.is_featured = z.featured, p.description = z.descr,
    p.images = CONCAT('["/uploads/', @b, '/zzl/', z.photo, '.webp"]')
WHERE p.business_id = @b;
INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, entered_at, created_at, created_by)
SELECT @b, p.id, 200, 0, 'adjustment', NOW(3), NOW(3), @u FROM products p WHERE p.business_id = @b;

-- Tasa del negocio (ficticia, solo para la demo).
INSERT INTO dollar_rates (business_id, rate, source, is_active) VALUES (@b, 40, 'manual', 1);

-- Rituales de servicio (los mismos de la plantilla de comida de Configuración › Servicio).
INSERT INTO servicio_rituales (business_id, texto, momento, activo, orden, updated_at) VALUES
  (@b, 'Saluda y preséntate', 'abrir', 1, 0, NOW(3)),
  (@b, 'Lleva agua y servilletas', 'abrir', 1, 1, NOW(3)),
  (@b, 'Pasa a preguntar cómo está todo', 'chequeo', 1, 2, NOW(3)),
  (@b, 'Ofrece postre o café', 'plato_fuerte', 1, 3, NOW(3)),
  (@b, 'Despídete e invítalos a volver', 'cobrada', 1, 4, NOW(3));

-- Ventas pagadas de días anteriores: Antonio ordena sus sugerencias por lo que más se vende.
DROP TEMPORARY TABLE IF EXISTS zz_venta;
CREATE TEMPORARY TABLE zz_venta (n INT, name VARCHAR(120), qty INT, dias INT) COLLATE utf8mb4_unicode_ci;
INSERT INTO zz_venta VALUES (1, 'Quesillo', 14, 1), (2, 'Marrón grande', 22, 1), (3, 'Arepa reina pepiada', 12, 2), (4, 'Papelón con limón', 9, 3);
INSERT INTO sales (business_id, cashier_id, ticket_number, status, origin, total_usd, total_bs, rate_used, sold_at, updated_at)
SELECT @b, @u, CONCAT('LCB-S', v.n), 'paid', 'pos', 0, 0, 40, NOW(3) - INTERVAL v.dias DAY, NOW(3) FROM zz_venta v;
INSERT INTO sale_items (sale_id, product_id, product_name, sale_mode, unit_label, quantity, price_per_unit_usd, subtotal_usd, subtotal_bs, rate_used)
SELECT s.id, p.id, p.name, 'unit', 'und', v.qty, p.price_per_unit_usd, v.qty * p.price_per_unit_usd, v.qty * p.price_per_unit_usd * 40, 40
FROM zz_venta v JOIN sales s ON s.business_id = @b AND s.ticket_number = CONCAT('LCB-S', v.n) JOIN products p ON p.business_id = @b AND p.name = v.name;
UPDATE sales s SET total_usd = (SELECT SUM(subtotal_usd) FROM sale_items WHERE sale_id = s.id), total_bs = (SELECT SUM(subtotal_bs) FROM sale_items WHERE sale_id = s.id)
WHERE s.business_id = @b;
DROP TEMPORARY TABLE zz_prod;
DROP TEMPORARY TABLE zz_venta;

-- ═════════════════════════════ TIENDA ═════════════════════════════
SET @slug = 'zzl-tienda';
INSERT INTO businesses (name, email, catalog_slug, onboarding_completed, settings, updated_at)
SELECT 'Ruta Andina Sport', 'tienda@zzl.test', @slug, 1, '{}', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug = @slug);
SET @t = (SELECT id FROM businesses WHERE catalog_slug = @slug);

INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT @t, 'Andrea', 'tienda-admin@zzl.test', '!no-login', 'admin', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'tienda-admin@zzl.test');
INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT @t, 'José', 'tienda-cajero@zzl.test', '!no-login', 'cashier', NOW(3) FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'tienda-cajero@zzl.test');
SET @ut = (SELECT id FROM users WHERE email = 'tienda-admin@zzl.test');

DELETE sp FROM sale_payments sp JOIN sales s ON s.id = sp.sale_id WHERE s.business_id = @t;
DELETE si FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.business_id = @t;
DELETE FROM sales WHERE business_id = @t;
DELETE oi FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.business_id = @t;
DELETE FROM orders WHERE business_id = @t;
DELETE FROM cash_movements WHERE business_id = @t;
DELETE FROM cash_registers WHERE business_id = @t;
DELETE FROM activity_logs WHERE business_id = @t;
DELETE FROM notifications WHERE business_id = @t;
DELETE FROM inventory_entries WHERE business_id = @t;
DELETE pv FROM product_variants pv JOIN products p ON p.id = pv.product_id WHERE p.business_id = @t;
DELETE FROM products WHERE business_id = @t;
DELETE FROM categories WHERE business_id = @t;
DELETE FROM payment_methods WHERE business_id = @t;
DELETE FROM dollar_rates WHERE business_id = @t;

UPDATE businesses SET name = 'Ruta Andina Sport', catalog_title = 'Ruta Andina Sport', catalog_template = 'premium',
  catalog_plan = 'negocio_activo', catalog_active = 1, active = 1, subscription_active = 1, subscription_expires_at = NULL,
  phone = '04241234567', whatsapp = '584241234567', ticket_prefix = 'RAS', city = 'Valencia', state = 'Carabobo',
  modules_enabled = 'pos,inventory,caja,pedidos,catalog,finanzas,reportes', segment = 'deportes', theme_color = '#0F766E',
  catalog_desc = 'Todo para correr, rodar y caminar la montaña.', catalog_hours = 'Lunes a sábado, 9:00 a 7:00',
  catalog_cover_path = CONCAT('/uploads/', @t, '/zzl/portada-tienda.webp'), logo_path = NULL,
  settings = JSON_OBJECT('catalogo_v2', TRUE, 'pos_modo_cuentas', FALSE,
    'cobro_precios', JSON_OBJECT('descuento_divisa', JSON_OBJECT('activo', TRUE, 'pct', 10)))
WHERE id = @t;

INSERT INTO payment_methods (business_id, name, type, currency, is_active, is_financing, sort_order) VALUES
  (@t, 'Efectivo USD', 'cash', 'USD', 1, 0, 1), (@t, 'Pago Móvil', 'transfer', 'VES', 1, 0, 2), (@t, 'Zelle', 'zelle', 'USD', 1, 0, 3);
UPDATE businesses SET settings = JSON_SET(settings, '$.catalog_divisa_methods',
  JSON_ARRAY((SELECT id FROM payment_methods WHERE business_id = @t AND name = 'Efectivo USD'), (SELECT id FROM payment_methods WHERE business_id = @t AND name = 'Zelle')))
WHERE id = @t;

INSERT INTO categories (business_id, name, sort_order, active) VALUES
  (@t, 'Calzado', 1, 1), (@t, 'Ropa técnica', 2, 1), (@t, 'Hidratación', 3, 1), (@t, 'Accesorios', 4, 1);

DROP TEMPORARY TABLE IF EXISTS zz_prod;
CREATE TEMPORARY TABLE zz_prod (name VARCHAR(120), cat VARCHAR(80), price DECIMAL(10,2), divisa DECIMAL(10,2), photo VARCHAR(40), descr VARCHAR(200), featured INT, stock INT) COLLATE utf8mb4_unicode_ci;
INSERT INTO zz_prod VALUES
  ('Zapato trail Cumbre',        'Calzado',      89.00, 80.00, 'zapato',    'Suela de tacos para barro y piedra. Drop de 6 mm.', 1, 12),
  ('Zapato ruta Ligero',         'Calzado',      75.00, 68.00, 'zapato2',   'Amortiguación media para asfalto.', 0, 9),
  ('Franela técnica Ávila',      'Ropa técnica', 22.00, 20.00, 'franela',   'Tela que seca rápido, costuras planas.', 1, 30),
  ('Short de carrera',           'Ropa técnica', 25.00, NULL,  'short',     'Bolsillo trasero con cierre.', 0, 18),
  ('Cortavientos plegable',      'Ropa técnica', 55.00, 49.00, 'chaqueta',  'Cabe en su propio bolsillo.', 1, 6),
  ('Termo 750 ml',               'Hidratación',  18.00, 16.00, 'termo',     'Mantiene el frío 12 horas.', 0, 25),
  ('Chaleco de hidratación 5 L', 'Hidratación',  45.00, 40.00, 'chaleco',   'Incluye dos frascos blandos de 500 ml.', 1, 7),
  ('Gorra running',              'Accesorios',   15.00, NULL,  'gorra',     'Visera flexible, banda absorbente.', 0, 20),
  ('Medias de compresión',       'Accesorios',   12.00, NULL,  'medias',    'Par, tallas S a L.', 0, 40),
  ('Lentes deportivos',          'Accesorios',   35.00, 32.00, 'lentes',    'Protección UV400.', 0, 10);

INSERT INTO products (business_id, name, price_per_unit_usd, cost_per_unit_usd, updated_at)
SELECT @t, z.name, z.price, ROUND(z.price * 0.55, 2), NOW(3) FROM zz_prod z;
UPDATE products p JOIN zz_prod z ON z.name = p.name JOIN categories c ON c.business_id = p.business_id AND c.name = z.cat
SET p.category_id = c.id, p.sale_mode = 'unit', p.active = 1, p.available_in_pos = 1, p.show_in_catalog = 1, p.catalog_visibility = 'visible',
    p.availability = 'in_stock', p.is_featured = z.featured, p.description = z.descr, p.wholesale_price_usd = z.divisa, p.precio_divisa = z.divisa,
    p.images = CONCAT('["/uploads/', @t, '/zzl/', z.photo, '.webp"]')
WHERE p.business_id = @t;
INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, entered_at, created_at, created_by)
SELECT @t, p.id, z.stock, 0, 'adjustment', NOW(3), NOW(3), @ut FROM products p JOIN zz_prod z ON z.name = p.name WHERE p.business_id = @t;
INSERT INTO dollar_rates (business_id, rate, source, is_active) VALUES (@t, 40, 'manual', 1);
DROP TEMPORARY TABLE zz_prod;

SELECT CONCAT(@b, ' ', @t) AS ids;
