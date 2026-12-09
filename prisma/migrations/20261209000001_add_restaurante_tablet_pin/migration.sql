-- Lote 4: tableta compartida con PIN. Aditiva: solo tablas nuevas, no toca ninguna existente.

-- CreateTable
CREATE TABLE `restaurante_tablets` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `token_hash` VARCHAR(64) NOT NULL,
    `idle_minutes` INTEGER NOT NULL DEFAULT 5,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `last_used_at` DATETIME(3) NULL,
    `revoked_at` DATETIME(3) NULL,

    UNIQUE INDEX `restaurante_tablets_token_hash_key`(`token_hash`),
    INDEX `restaurante_tablets_business_id_idx`(`business_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `restaurante_user_pins` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `user_id` INTEGER NOT NULL,
    `pin_hash` VARCHAR(255) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `restaurante_user_pins_user_id_key`(`user_id`),
    INDEX `restaurante_user_pins_business_id_idx`(`business_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `restaurante_tablet_attempts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `tablet_id` INTEGER NOT NULL,
    `user_id` INTEGER NOT NULL,
    `failed_count` INTEGER NOT NULL DEFAULT 0,
    `locked_until` DATETIME(3) NULL,

    UNIQUE INDEX `restaurante_tablet_attempts_tablet_id_user_id_key`(`tablet_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `restaurante_tablet_attempts` ADD CONSTRAINT `restaurante_tablet_attempts_tablet_id_fkey` FOREIGN KEY (`tablet_id`) REFERENCES `restaurante_tablets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
