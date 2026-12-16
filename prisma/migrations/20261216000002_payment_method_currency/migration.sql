-- Moneda del método de pago (autorizado por Carlos, 2026-12-15). El tipo (PmType) no dice la moneda:
-- "Efectivo USD" y "Efectivo Bs" son ambos `cash`. Desde aquí el cobro lee `currency` (lib/payment-currency.ts).

-- AlterTable
ALTER TABLE `payment_methods` ADD COLUMN `currency` ENUM('VES', 'USD') NOT NULL DEFAULT 'VES';

-- Relleno único (idempotente): zelle y binance → USD; efectivo cuyo nombre diga usd, $, dólar, dolar o divisa → USD.
-- El resto queda en VES (default). Después el dueño lo cambia en Configuración › Métodos de pago.
UPDATE `payment_methods` SET `currency` = 'USD' WHERE `type` IN ('zelle', 'binance');
UPDATE `payment_methods` SET `currency` = 'USD'
 WHERE `type` = 'cash'
   AND (LOWER(`name`) LIKE '%usd%'
     OR `name` LIKE '%$%'
     OR LOWER(`name`) LIKE '%dólar%'
     OR LOWER(`name`) LIKE '%dolar%'
     OR LOWER(`name`) LIKE '%divisa%');
