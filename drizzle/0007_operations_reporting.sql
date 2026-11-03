-- Additive operations schema. Review/apply separately; never seeds or rewrites legacy rows.
CREATE TABLE `deviceMovements` (
  `id` int AUTO_INCREMENT NOT NULL, `requestId` varchar(80) NOT NULL, `requestHash` varchar(64) NOT NULL,
  `deviceId` int NOT NULL, `imei` varchar(15) NOT NULL, `branchId` int NOT NULL, `destinationBranchId` int,
  `kind` enum('transfer','custody','pending_sale','repair') NOT NULL,
  `status` enum('open','received','returned','sold','cancelled') NOT NULL DEFAULT 'open',
  `recipientName` varchar(160) NOT NULL, `reason` text NOT NULL, `dueAt` timestamp NULL,
  `dispatchedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, `createdBy` int NOT NULL,
  `closedAt` timestamp NULL, `closedBy` int, `saleId` int, `expectedAmountHalala` int, `costHalala` int NOT NULL,
  PRIMARY KEY (`id`), UNIQUE KEY `movement_request_uq` (`requestId`), UNIQUE KEY `movement_sale_uq` (`saleId`),
  KEY `movement_branch_status_idx` (`branchId`,`status`), KEY `movement_destination_idx` (`destinationBranchId`,`status`), KEY `movement_device_idx` (`deviceId`)
);
--> statement-breakpoint
CREATE TABLE `movementPayments` (
  `id` int AUTO_INCREMENT NOT NULL, `requestId` varchar(80) NOT NULL, `requestHash` varchar(64) NOT NULL, `movementId` int NOT NULL,
  `method` enum('cash','card','mada_model','bank_transfer','tabby_model','tamara_model','emkan_model','other') NOT NULL,
  `amountHalala` int NOT NULL, `status` enum('recorded','manual_confirmed','provider_confirmed','failed') NOT NULL DEFAULT 'recorded',
  `paidAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, `createdBy` int NOT NULL, `confirmedBy` int, `reference` varchar(160),
  PRIMARY KEY (`id`), UNIQUE KEY `movement_payment_request_uq` (`requestId`), KEY `movement_payment_idx` (`movementId`,`paidAt`), KEY `movement_payment_date_idx` (`paidAt`)
);
--> statement-breakpoint
CREATE TABLE `cashDays` (
  `id` int AUTO_INCREMENT NOT NULL, `branchId` int NOT NULL, `date` varchar(10) NOT NULL, `openingHalala` int NOT NULL,
  `status` enum('open','closed') NOT NULL DEFAULT 'open', `revision` int NOT NULL DEFAULT 0, `currentClosingId` int,
  `openedBy` int NOT NULL, `openedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `reopenedBy` int, `reopenedAt` timestamp NULL, `reopenReason` text,
  PRIMARY KEY (`id`), UNIQUE KEY `cash_day_branch_date_uq` (`branchId`,`date`)
);
--> statement-breakpoint
CREATE TABLE `cashEntries` (
  `id` int AUTO_INCREMENT NOT NULL, `requestId` varchar(80) NOT NULL, `requestHash` varchar(64) NOT NULL, `branchId` int NOT NULL, `date` varchar(10) NOT NULL,
  `category` enum('expense','refund','deposit','withdrawal') NOT NULL,
  `method` enum('cash','card','mada_model','bank_transfer','tabby_model','tamara_model','emkan_model','other') NOT NULL,
  `amountHalala` int NOT NULL, `reason` text NOT NULL, `movementId` int, `createdBy` int NOT NULL, `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`), UNIQUE KEY `cash_entry_request_uq` (`requestId`), KEY `cash_entry_branch_date_idx` (`branchId`,`date`), KEY `cash_entry_movement_idx` (`movementId`)
);
--> statement-breakpoint
CREATE TABLE `cashClosings` (
  `id` int AUTO_INCREMENT NOT NULL, `cashDayId` int NOT NULL, `branchId` int NOT NULL, `date` varchar(10) NOT NULL, `revision` int NOT NULL,
  `openingHalala` int NOT NULL, `expectedHalala` bigint NOT NULL, `countedHalala` int NOT NULL, `varianceHalala` bigint NOT NULL,
  `sourceFingerprint` varchar(64) NOT NULL, `snapshot` text NOT NULL, `closedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, `closedBy` int NOT NULL, `note` text,
  PRIMARY KEY (`id`), UNIQUE KEY `cash_closing_revision_uq` (`cashDayId`,`revision`), KEY `cash_closing_branch_date_idx` (`branchId`,`date`)
);
