-- Modo mesero en tableta (Carlos, 2026-12-16): el mesero toma pedidos y marcha a cocina sobre las MISMAS cuentas del Modo Caja.
-- 1. Rol restringido `mesero` (denegación por defecto en middleware.ts). El enum conserva todos los valores previos.
ALTER TABLE `users` MODIFY `role` ENUM('super_admin', 'admin', 'cashier', 'operador_reservas', 'waiter', 'kitchen', 'mesero') NOT NULL DEFAULT 'cashier';

-- 2. "Pedir la cuenta": marca del borrador que la caja ve como badge. Muere con el borrador al cobrar.
ALTER TABLE `sales` ADD COLUMN `pide_cuenta_at` DATETIME(3) NULL;

-- 3. Nota de cocina por línea ("sin cebolla"), editable en la cuenta abierta y impresa en la comanda.
ALTER TABLE `sale_items` ADD COLUMN `nota` VARCHAR(80) NULL;
