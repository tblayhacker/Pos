-- Additive schema widening only; intentionally not applied.
-- Existing identityNumber values are NOT migrated here: they may be plaintext or
-- otherwise unversioned. Re-encrypting automatically would require exporting the
-- old values into application memory and a verified secret; replacing ambiguous
-- legacy values risks silent corruption. They are treated as legacy plaintext by
-- the crypto helper and must be handled in a separately authorized migration.
ALTER TABLE `customers` MODIFY `identityNumber` varchar(256) NULL;
--> statement-breakpoint
ALTER TABLE `purchases` MODIFY `identityNumber` varchar(256) NULL;
