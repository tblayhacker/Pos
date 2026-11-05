CREATE TABLE IF NOT EXISTS `googleAccounts` (
  `userId` int NOT NULL,
  `subject` varchar(255) NOT NULL,
  `emailAtLink` varchar(320) NOT NULL,
  `linkedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`userId`),
  UNIQUE KEY `google_accounts_subject_uq` (`subject`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `googleLoginFlows` (
  `stateHash` varchar(64) NOT NULL,
  `browserHash` varchar(64) NOT NULL,
  `nonce` varchar(43) NOT NULL,
  `codeVerifier` varchar(43) NOT NULL,
  `expiresAt` timestamp NOT NULL,
  `consumedAt` timestamp NULL,
  PRIMARY KEY (`stateHash`),
  KEY `google_flows_expiry_idx` (`expiresAt`)
);
