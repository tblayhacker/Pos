-- 0001_branchpos_domain: additive POS domain schema; intentionally not applied.
CREATE TABLE `branches` (`id` int AUTO_INCREMENT PRIMARY KEY, `name` varchar(120) NOT NULL, `code` varchar(32) NOT NULL UNIQUE, `city` varchar(100), `active` int NOT NULL DEFAULT 1, `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE TABLE `branchUsers` (`id` int AUTO_INCREMENT PRIMARY KEY, `userId` int NOT NULL, `branchId` int NOT NULL, `role` enum('manager','employee') NOT NULL DEFAULT 'employee', `active` int NOT NULL DEFAULT 1, UNIQUE KEY `branchUsers_user_branch_uq` (`userId`,`branchId`));
--> statement-breakpoint
CREATE TABLE `inventoryDevices` (`id` int AUTO_INCREMENT PRIMARY KEY, `imei` varchar(15) NOT NULL UNIQUE, `company` varchar(100) NOT NULL, `model` varchar(120) NOT NULL, `color` varchar(60), `capacity` varchar(40), `condition` enum('new','used') NOT NULL, `costHalala` int NOT NULL, `priceHalala` int NOT NULL, `branchId` int NOT NULL, `status` enum('available','sold','reserved','returned') NOT NULL DEFAULT 'available', `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY `inventory_branch_status_idx` (`branchId`,`status`));
--> statement-breakpoint
CREATE TABLE `customers` (`id` int AUTO_INCREMENT PRIMARY KEY, `name` varchar(160) NOT NULL, `phone` varchar(32), `identityNumber` varchar(64), `kind` enum('customer','supplier') NOT NULL DEFAULT 'customer', `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE TABLE `sales` (`id` int AUTO_INCREMENT PRIMARY KEY, `transactionId` varchar(80) NOT NULL UNIQUE, `branchId` int NOT NULL, `customerId` int, `totalHalala` int NOT NULL, `status` enum('pending_sync','completed','returned','sync_conflict') NOT NULL DEFAULT 'completed', `soldAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, `createdBy` int NOT NULL, KEY `sales_branch_date_idx` (`branchId`,`soldAt`));
--> statement-breakpoint
CREATE TABLE `saleItems` (`id` int AUTO_INCREMENT PRIMARY KEY, `saleId` int NOT NULL, `deviceId` int NOT NULL, `imei` varchar(15) NOT NULL, `unitPriceHalala` int NOT NULL, `costHalala` int NOT NULL, UNIQUE KEY `saleItems_imei_uq` (`imei`));
--> statement-breakpoint
CREATE TABLE `payments` (`id` int AUTO_INCREMENT PRIMARY KEY, `saleId` int NOT NULL, `amountHalala` int NOT NULL, `method` enum('cash','card','bank_transfer','mada_model','tabby_model','tamara_model','emkan_model','other') NOT NULL, `status` enum('pending','completed','failed') NOT NULL DEFAULT 'completed');
--> statement-breakpoint
CREATE TABLE `purchases` (`id` int AUTO_INCREMENT PRIMARY KEY, `transactionId` varchar(80) NOT NULL UNIQUE, `branchId` int NOT NULL, `supplierId` int, `personName` varchar(160), `identityNumber` varchar(64), `deviceId` int NOT NULL, `imei` varchar(15) NOT NULL UNIQUE, `costHalala` int NOT NULL, `paymentMethod` varchar(40) NOT NULL, `status` enum('pending_sync','completed','sync_conflict') NOT NULL DEFAULT 'completed', `purchasedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, `createdBy` int NOT NULL);
--> statement-breakpoint
CREATE TABLE `auditEvents` (`id` int AUTO_INCREMENT PRIMARY KEY, `branchId` int NOT NULL, `entityType` varchar(40) NOT NULL, `entityId` int NOT NULL, `action` varchar(40) NOT NULL, `actorId` int NOT NULL, `details` text, `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE TABLE `syncConflicts` (`id` int AUTO_INCREMENT PRIMARY KEY, `transactionId` varchar(80) NOT NULL, `branchId` int NOT NULL, `payload` text NOT NULL, `status` enum('open','resolved','rejected') NOT NULL DEFAULT 'open', `reviewedBy` int, `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY `sync_conflicts_status_idx` (`status`));
