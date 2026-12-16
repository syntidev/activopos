-- Conciliación de drift (2026-12-16): estas columnas/índices/FK existen en schema.prisma y en PRODUCCIÓN
-- (se aplicaron con `db push` en el VPS) pero ninguna migración las creaba, así que una base nueva levantada
-- solo con `migrate deploy` quedaba sin el estándar contable de devoluciones (regla 2 y 3 de CLAUDE.md).
-- ⚠️ VPS: NO ejecutar este SQL allí. Marcarla aplicada SIN correrla:
--   npx prisma migrate resolve --applied 20261216000001_reconcile_drift
-- (antes, verificar en solo lectura: npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
--  debe decir "This is an empty migration.").

-- AlterTable
ALTER TABLE `return_items` ADD COLUMN `cost_per_unit_usd` DECIMAL(10, 4) NULL,
    ADD COLUMN `sale_item_id` INTEGER NULL;

-- AlterTable
ALTER TABLE `returns` ADD COLUMN `refund_payment_method_id` INTEGER NULL;

-- CreateIndex
CREATE INDEX `return_items_sale_item_id_idx` ON `return_items`(`sale_item_id`);

-- AddForeignKey
ALTER TABLE `returns` ADD CONSTRAINT `returns_refund_payment_method_id_fkey` FOREIGN KEY (`refund_payment_method_id`) REFERENCES `payment_methods`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `return_items` ADD CONSTRAINT `return_items_sale_item_id_fkey` FOREIGN KEY (`sale_item_id`) REFERENCES `sale_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
