CREATE TABLE `operationReceipts` (
  `id` int AUTO_INCREMENT NOT NULL,
  `kind` enum('sale','purchase') NOT NULL,
  `transactionId` varchar(80) NOT NULL,
  `requestHash` varchar(64) NOT NULL,
  `actorId` int NOT NULL,
  `branchId` int NOT NULL,
  `resultId` int NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `operationReceipts_id` PRIMARY KEY (`id`),
  CONSTRAINT `operation_receipts_kind_transaction_uq` UNIQUE (`kind`,`transactionId`)
);
