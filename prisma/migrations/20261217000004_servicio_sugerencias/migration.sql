-- Servicio inteligente F2 (Carlos, 2026-12-17): venta sugerida "Combina con…".
-- 1. servicio_sugerencias: cada tarjeta de Antonio con producto y su resultado (mostrada / agregada / ignorada), por usuario y cuenta.
--    cuenta_id y los productos SIN llave foránea: el borrador se borra al cobrar y los nombres se copian (la historia no cambia).
-- 2. Índice sales(business_id, status, created_at): los pares se leen de las ventas realizadas de los últimos 60 días.
-- Solo una tabla y un índice nuevos: ninguna columna existente cambia.
-- CreateTable
CREATE TABLE `servicio_sugerencias` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `user_id` INTEGER NOT NULL,
    `cuenta_id` INTEGER NOT NULL,
    `cuenta_etiqueta` VARCHAR(60) NOT NULL,
    `tipo` VARCHAR(10) NOT NULL,
    `producto_id` INTEGER NOT NULL,
    `producto_nombre` VARCHAR(120) NOT NULL,
    `origen_id` INTEGER NULL,
    `origen_nombre` VARCHAR(120) NULL,
    `franja` VARCHAR(10) NOT NULL,
    `resultado` VARCHAR(10) NOT NULL,
    `precio_usd` DECIMAL(10, 4) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `servicio_sugerencias_business_id_created_at_idx`(`business_id`, `created_at`),
    INDEX `servicio_sugerencias_business_id_user_id_created_at_idx`(`business_id`, `user_id`, `created_at`),
    UNIQUE INDEX `servicio_sugerencias_cuenta_id_producto_id_key`(`cuenta_id`, `producto_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `sales_business_id_status_created_at_idx` ON `sales`(`business_id`, `status`, `created_at`);

-- AddForeignKey
ALTER TABLE `servicio_sugerencias` ADD CONSTRAINT `servicio_sugerencias_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `servicio_sugerencias` ADD CONSTRAINT `servicio_sugerencias_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

