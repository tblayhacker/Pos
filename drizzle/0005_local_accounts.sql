CREATE TABLE `accountCredentials` (
  `userId` int NOT NULL,
  `username` varchar(40) NOT NULL,
  `email` varchar(320) NOT NULL,
  `passwordHash` varchar(256) NOT NULL,
  `pinHash` varchar(256),
  `accountRole` enum('owner','general_manager','branch_manager','employee') NOT NULL DEFAULT 'employee',
  `accountStatus` enum('pending','active','suspended') NOT NULL DEFAULT 'pending',
  `emailVerifiedAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `accountCredentials_userId` PRIMARY KEY (`userId`),
  CONSTRAINT `account_username_uq` UNIQUE (`username`),
  CONSTRAINT `account_email_uq` UNIQUE (`email`)
);
--> statement-breakpoint
CREATE TABLE `accountSessions` (
  `id` int AUTO_INCREMENT NOT NULL,
  `userId` int NOT NULL,
  `tokenHash` varchar(64) NOT NULL,
  `expiresAt` timestamp NOT NULL,
  `lastActivity` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `pinLocked` int NOT NULL DEFAULT 0,
  `pinAttempts` int NOT NULL DEFAULT 0,
  `revokedAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `accountSessions_id` PRIMARY KEY (`id`),
  CONSTRAINT `account_session_token_uq` UNIQUE (`tokenHash`)
);
--> statement-breakpoint
CREATE INDEX `account_sessions_user_idx` ON `accountSessions` (`userId`);
--> statement-breakpoint
CREATE TABLE `accountChallenges` (
  `id` int AUTO_INCREMENT NOT NULL,
  `userId` int NOT NULL,
  `purpose` enum('password','username','verify_email') NOT NULL,
  `codeHash` varchar(256) NOT NULL,
  `attempts` int NOT NULL DEFAULT 0,
  `expiresAt` timestamp NOT NULL,
  `consumedAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `accountChallenges_id` PRIMARY KEY (`id`)
);
--> statement-breakpoint
CREATE INDEX `account_challenges_user_purpose_idx` ON `accountChallenges` (`userId`,`purpose`);
--> statement-breakpoint
CREATE TABLE `accountThrottles` (
  `keyHash` varchar(64) NOT NULL,
  `windowStart` timestamp NOT NULL,
  `attempts` int NOT NULL DEFAULT 0,
  CONSTRAINT `accountThrottles_keyHash` PRIMARY KEY (`keyHash`)
);
--> statement-breakpoint
CREATE TABLE `accountMailQuota` (
  `day` varchar(10) NOT NULL,
  `attempts` int NOT NULL DEFAULT 0,
  CONSTRAINT `accountMailQuota_day` PRIMARY KEY (`day`)
);
--> statement-breakpoint
CREATE TABLE `accountAudit` (
  `id` int AUTO_INCREMENT NOT NULL,
  `actorId` int NOT NULL,
  `targetId` int NOT NULL,
  `action` varchar(64) NOT NULL,
  `details` text,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `accountAudit_id` PRIMARY KEY (`id`)
);
--> statement-breakpoint
CREATE INDEX `account_audit_target_idx` ON `accountAudit` (`targetId`,`createdAt`);
