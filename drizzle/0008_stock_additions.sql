-- Reviewed/apply separately. Additive only; no seeds, account changes or live writes.
CREATE TABLE IF NOT EXISTS `stockAdditions` (
  `id` int AUTO_INCREMENT NOT NULL,
  `source` enum('stockAddition') NOT NULL DEFAULT 'stockAddition',
  `transactionId` varchar(80) NOT NULL,
  `requestHash` varchar(64) NOT NULL,
  `branchId` int NOT NULL,
  `deviceId` int NOT NULL,
  `imei` varchar(15) NOT NULL,
  `costHalala` int NOT NULL,
  `suggestedPriceHalala` int NULL,
  `reason` varchar(1000) NOT NULL,
  `addedAt` timestamp NOT NULL,
  `createdBy` int NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `stock_additions_transaction_uq` (`transactionId`),
  UNIQUE KEY `stock_additions_device_uq` (`deviceId`),
  UNIQUE KEY `stock_additions_imei_uq` (`imei`),
  KEY `stock_additions_branch_date_idx` (`branchId`, `addedAt`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `stockAdditionPayments` (
  `id` int AUTO_INCREMENT NOT NULL,
  `stockAdditionId` int NOT NULL,
  `method` enum('cash','bank_transfer','other') NOT NULL,
  `amountHalala` int NOT NULL,
  PRIMARY KEY (`id`),
  KEY `stock_addition_payments_parent_idx` (`stockAdditionId`)
);
-- Existing TiDB-compatible domain uses application-validated relations rather than
-- FK DDL. Parent/device/payment links are atomically written and backup-validated.
