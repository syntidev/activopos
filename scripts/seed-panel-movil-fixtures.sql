-- Fixtures de auditoría móvil del panel — SOLO negocio ZZ 217 (BD temporal; nunca 33, 55 ni 87).
-- Uso: mysql -uroot -h127.0.0.1 <BD_TEMPORAL> < scripts/seed-panel-movil-fixtures.sql   (idempotente)
SET NAMES utf8mb4;
SET @b = 217;
UPDATE businesses SET catalog_plan = 'operacion', restaurante_enabled = 1, subscription_active = 1, subscription_expires_at = NULL,
  modules_enabled = 'pos,inventory,caja,pedidos,catalog,finanzas,reportes,analytics,suppliers,kds' WHERE id = @b;

INSERT INTO payment_methods (business_id, name, type, is_active, sort_order)
SELECT @b, v.n, v.t, 1, v.o FROM (SELECT 'Efectivo USD' n, 'cash' t, 1 o UNION SELECT 'Pago móvil', 'transfer', 2 UNION SELECT 'Zelle', 'zelle', 3) v
WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id = @b);

-- Stock para los 3 productos con precio (el POS no vende sin existencias)
INSERT INTO inventory_entries (business_id, product_id, quantity, waste, cost_per_unit_usd, entry_type, entered_at, created_at, created_by)
SELECT @b, p.id, 20, 0, 2, 'adjustment', NOW(3), NOW(3), 162 FROM products p
WHERE p.business_id = @b AND p.price_per_unit_usd > 0 AND NOT EXISTS (SELECT 1 FROM inventory_entries e WHERE e.product_id = p.id);

-- Restaurante: salón con 4 mesas
INSERT INTO service_areas (business_id, name, sort_order, active) SELECT @b, 'Salón ZZ', 0, 1 FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM service_areas WHERE business_id = @b);
SET @a = (SELECT id FROM service_areas WHERE business_id = @b ORDER BY id LIMIT 1);
INSERT INTO dining_tables (business_id, area_id, label, capacity, shape, pos_x, pos_y, width, height, rotation, active, cleaning_pending)
SELECT @b, @a, v.l, 4, 'rect', v.x, v.y, 2, 2, 0, 1, 0 FROM (SELECT 'M1' l, 0 x, 0 y UNION SELECT 'M2', 3, 0 UNION SELECT 'M3', 0, 3 UNION SELECT 'M4', 3, 3) v
WHERE NOT EXISTS (SELECT 1 FROM dining_tables WHERE business_id = @b);

INSERT INTO prep_stations (business_id, name, color, warn_min, critical_min, is_default, sort_order, active, display_mode, voice_enabled)
SELECT @b, 'Cocina', NULL, 10, 20, 1, 0, 1, 'texto', 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM prep_stations WHERE business_id = @b);

-- KDS: 2 tickets en cocina (origen pos, uno recibido y otro en preparación)
INSERT INTO orders (business_id, order_number, status, origin, client_name, total_usd, total_bs, rate_used, send_to_kds, created_at, updated_at)
SELECT @b, v.n, v.s, 'pos', v.c, 15, 15 * 1081.8755, 1081.8755, 1, NOW(3) - INTERVAL v.m MINUTE, NOW(3)
FROM (SELECT 'ZZ-KDS-1' n, 'received' s, 'Cliente ZZ Uno' c, 4 m UNION SELECT 'ZZ-KDS-2', 'preparing', 'Cliente ZZ Dos', 12) v
WHERE NOT EXISTS (SELECT 1 FROM orders WHERE business_id = @b AND order_number = v.n);
INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd)
SELECT o.id, p.id, p.name, 2, p.price_per_unit_usd, 2 * p.price_per_unit_usd FROM orders o JOIN products p ON p.business_id = @b AND p.price_per_unit_usd > 0
WHERE o.business_id = @b AND o.order_number LIKE 'ZZ-KDS-%' AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id);

UPDATE payment_methods SET name = 'Pago móvil' WHERE business_id = @b AND type = 'transfer';
