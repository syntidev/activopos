-- Cobro adicional en un pedido ya cobrado: la venta adicional se enlaza al pedido (Order.sale_id es 1:1 y queda para la original).
-- AlterTable
ALTER TABLE `sales` ADD COLUMN `extra_of_order_id` INTEGER NULL;

-- CreateIndex
CREATE INDEX `sales_extra_of_order_id_idx` ON `sales`(`extra_of_order_id`);

-- AddForeignKey
ALTER TABLE `sales` ADD CONSTRAINT `sales_extra_of_order_id_fkey` FOREIGN KEY (`extra_of_order_id`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
