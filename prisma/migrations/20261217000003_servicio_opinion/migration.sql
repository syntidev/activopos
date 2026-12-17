-- Servicio inteligente F3 — opinión del cliente (Carlos, 2026-12-17).
-- 1. Atención de la venta: borrador del Modo Caja/mesero del que nació, su etiqueta y quien lo abrió (interno).
ALTER TABLE `sales` ADD COLUMN `atencion_draft_id` INTEGER NULL,
    ADD COLUMN `atencion_label` VARCHAR(40) NULL,
    ADD COLUMN `atendio_id` INTEGER NULL;
CREATE INDEX `sales_business_id_atencion_draft_id_idx` ON `sales`(`business_id`, `atencion_draft_id`);

-- 2. Opinión privada: una por venta (sale_id único = token de un solo uso).
CREATE TABLE `customer_feedback` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `sale_id` INTEGER NOT NULL,
    `rating` INTEGER NOT NULL,
    `comentario` VARCHAR(500) NULL,
    `chips` JSON NULL,
    `mesa` VARCHAR(40) NULL,
    `atendio_id` INTEGER NULL,
    `origen` VARCHAR(10) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `customer_feedback_sale_id_key`(`sale_id`),
    INDEX `customer_feedback_business_id_created_at_idx`(`business_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `customer_feedback` ADD CONSTRAINT `customer_feedback_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `customer_feedback` ADD CONSTRAINT `customer_feedback_sale_id_fkey` FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
