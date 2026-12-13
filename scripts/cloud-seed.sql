-- Semilla mínima SOLO para la base temporal de la nube (la corre scripts/cloud-setup.sh). Datos sintéticos, ninguno real.
-- Reproduce lo que las specs asumen del tenant base: negocio 80, admin 79, medios de pago y una tasa BCV de prueba.
-- Idempotente: INSERT IGNORE por id / clave única.
INSERT IGNORE INTO businesses (id, name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
VALUES (80, 'Demo Nube', 'demo-nube@example.test', 'demo-nube', 1, 'Demo Nube', 1, 'pruebas', 'negocio_activo', 'generic', '{}', NOW(3));

-- Contraseña inválida a propósito: los specs firman su propio JWT, nadie inicia sesión con este usuario.
INSERT IGNORE INTO users (id, business_id, name, email, password, role, updated_at)
VALUES (79, 80, 'Admin Demo', 'demo-nube-admin@example.test', '!no-login', 'admin', NOW(3));

INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
SELECT 80, v.name, v.type, 1, 0, v.ord FROM (
  SELECT 'Efectivo USD' AS name, 'cash' AS type, 1 AS ord
  UNION ALL SELECT 'Pago Móvil', 'transfer', 2
  UNION ALL SELECT 'Zelle', 'zelle', 3
) v
WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id = 80);

-- Tasa BCV global de prueba (business_id NULL): valor ficticio, solo para que getActiveRate responda.
INSERT INTO dollar_rates (business_id, rate, source, is_active)
SELECT NULL, 40.0000, 'bcv', 1 WHERE NOT EXISTS (SELECT 1 FROM dollar_rates);
