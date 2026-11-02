-- Preserve all records; scope uniqueness to the original sale line.
ALTER TABLE `saleItems` DROP INDEX `saleItems_imei_uq`, ADD UNIQUE KEY `saleItems_sale_imei_uq` (`saleId`, `imei`);
--> statement-breakpoint
ALTER TABLE `returns` DROP INDEX `imei`, ADD UNIQUE KEY `returns_sale_item_uq` (`saleItemId`);
