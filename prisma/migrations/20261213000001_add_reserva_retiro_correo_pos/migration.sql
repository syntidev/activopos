-- AlterTable
ALTER TABLE `reservas` ADD COLUMN `codigo_retiro` VARCHAR(8) NULL,
    ADD COLUMN `codigo_retiro_hash` VARCHAR(64) NULL,
    ADD COLUMN `correo_at` DATETIME(3) NULL,
    ADD COLUMN `correo_error` VARCHAR(200) NULL,
    ADD COLUMN `correo_estado` VARCHAR(10) NULL,
    ADD COLUMN `entrega_motivo` VARCHAR(200) NULL,
    ADD COLUMN `entregado_at` DATETIME(3) NULL,
    ADD COLUMN `entregado_por` INTEGER NULL,
    ADD COLUMN `sale_id` INTEGER NULL;

-- CreateIndex
CREATE INDEX `reservas_business_id_codigo_retiro_hash_idx` ON `reservas`(`business_id`, `codigo_retiro_hash`);

-- CreateIndex
CREATE INDEX `reservas_sale_id_idx` ON `reservas`(`sale_id`);

-- AddForeignKey
ALTER TABLE `reservas` ADD CONSTRAINT `reservas_sale_id_fkey` FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

