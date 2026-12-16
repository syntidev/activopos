-- Semilla mínima SOLO para la base temporal de la nube (la corre scripts/cloud-setup.sh). Datos sintéticos, ninguno real.
-- Reproduce lo que las specs asumen: negocio 80 (slug boutique-demo) con admin 79, negocio 87 (slug onbike), tenant propio de CLI-D
-- 267 'ZZ D Pruebas' (admin 212, cajero 213, slug zzd-pruebas), medios de pago y una tasa BCV de prueba.
-- Los demas tenants ZZ (zza-pruebas, zzb-pruebas, zzd-aislamiento) los crean sus propios helpers de tests/.
-- Idempotente: INSERT IGNORE por id / clave única.
INSERT IGNORE INTO businesses (id, name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
VALUES (80, 'Demo Nube', 'demo-nube@example.test', 'boutique-demo', 1, 'Demo Nube', 1, 'pruebas', 'negocio_activo', 'generic', '{}', NOW(3));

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

-- Negocio 87 "onbike": las specs lo leen por id (SELECT catalog_slug ... WHERE id=87) y por slug en /catalogo-premium/onbike.
INSERT IGNORE INTO businesses (id, name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, reservas_enabled, settings, updated_at)
VALUES (87, 'OnBike Demo', 'onbike@example.test', 'onbike', 1, 'OnBike Demo', 1, 'pruebas', 'negocio_activo', 'premium', 1, '{}', NOW(3));

-- Tenant propio de CLI-D (tests/d-tenant.ts): el nombre DEBE empezar por "ZZ D" (assertOwnTenant aborta si no).
INSERT IGNORE INTO businesses (id, name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
VALUES (267, 'ZZ D Pruebas', 'zzd-pruebas@example.test', 'zzd-pruebas', 1, 'ZZ D Pruebas', 1, 'pruebas', 'negocio_activo', 'generic', '{}', NOW(3));

-- Contraseña inválida a propósito: los specs firman su propio JWT.
INSERT IGNORE INTO users (id, business_id, name, email, password, role, updated_at) VALUES
  (212, 267, 'ZZ D Admin', 'zzd-admin@example.test', '!no-login', 'admin', NOW(3)),
  (213, 267, 'ZZ D Cajero', 'zzd-cajero@example.test', '!no-login', 'cashier', NOW(3));

INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
SELECT 267, v.name, v.type, 1, 0, v.ord FROM (
  SELECT 'Efectivo USD' AS name, 'cash' AS type, 1 AS ord
  UNION ALL SELECT 'Pago Móvil', 'transfer', 2
  UNION ALL SELECT 'Zelle', 'zelle', 3
) v
WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id = 267);

-- Un super_admin de prueba (admin-plantillas, admin-publicar-catalogo, pagos-lote lo buscan: "hace falta un super_admin en la DB local").
-- Contraseña inválida a propósito: los specs firman su propio JWT.
INSERT INTO users (business_id, name, email, password, role, updated_at)
SELECT 80, 'ZZ Super Admin', 'zz-superadmin@example.test', '!no-login', 'super_admin', NOW(3)
WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'super_admin');

-- Una categoría en el 267: Alta rápida (/api/quick-add/context) usa la primera categoría del negocio.
INSERT INTO categories (business_id, name, sort_order, active)
SELECT 267, 'ZZ D General', 0, 1 WHERE NOT EXISTS (SELECT 1 FROM categories WHERE business_id = 267);

-- Alta rápida (alta-rapida, alta-rapida-camara) elige la categoría "Accesorios" del 267 por etiqueta.
INSERT INTO categories (business_id, name, sort_order, active)
SELECT 267, 'Accesorios', 1, 1 WHERE NOT EXISTS (SELECT 1 FROM categories WHERE business_id = 267 AND name = 'Accesorios');

-- "Efectivo Bs" en el 267: pos-core (T05) cobra con ese medio, como el negocio demo de prisma/seed.ts.
INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
SELECT 267, 'Efectivo Bs', 'cash', 1, 0, 0 WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id = 267 AND name = 'Efectivo Bs');
