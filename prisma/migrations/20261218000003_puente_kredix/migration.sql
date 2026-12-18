-- Puente Kredix ↔ ActivoPOS, fase 1 (contrato v1, 2026-12-18). Todo aditivo: columnas con default y una tabla nueva.
ALTER TABLE `businesses` ADD COLUMN `kredix_enabled` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `products` ADD COLUMN `lleva_serial` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `clients` ADD COLUMN `kredix_cliente_id` INTEGER NULL;
CREATE INDEX `clients_business_id_kredix_cliente_id_idx` ON `clients`(`business_id`, `kredix_cliente_id`);
ALTER TABLE `payment_methods` ADD COLUMN `is_kredix` BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE `kredix_envios` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `sale_id` INTEGER NOT NULL,
    `tipo` VARCHAR(10) NOT NULL,
    `referencia_externa` VARCHAR(80) NOT NULL,
    `venta_referencia` VARCHAR(80) NULL,
    `client_id` INTEGER NULL,
    `payload` JSON NOT NULL,
    `estado` VARCHAR(12) NOT NULL DEFAULT 'pendiente',
    `intentos` INTEGER NOT NULL DEFAULT 0,
    `proximo_intento` DATETIME(3) NULL,
    `ultimo_error` VARCHAR(500) NULL,
    `respuesta` JSON NULL,
    `kredix_compra_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `kredix_envios_referencia_externa_key`(`referencia_externa`),
    INDEX `kredix_envios_business_id_estado_idx`(`business_id`, `estado`),
    INDEX `kredix_envios_sale_id_idx`(`sale_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `kredix_envios` ADD CONSTRAINT `kredix_envios_sale_id_fkey` FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
