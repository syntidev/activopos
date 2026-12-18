-- El mesero arma la cuenta (Carlos, 2026-12-17): "Partes iguales" desde la tableta NO cobra; pide la cuenta en N partes y la
-- caja abre Partes iguales con ese N. Muere con la marca de "Pedir la cuenta" (Deshacer la borra). Null = sin partes.
ALTER TABLE `sales` ADD COLUMN `pide_cuenta_partes` TINYINT NULL;
