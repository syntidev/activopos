-- Género del producto (hombre | mujer | unisex | ninos). Aditivo: columna nullable sin default; las filas existentes quedan sin clasificar.
ALTER TABLE `products` ADD COLUMN `gender` VARCHAR(10) NULL;
