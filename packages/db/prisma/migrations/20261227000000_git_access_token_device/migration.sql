-- Disconnecting a device revokes the Git access tokens that it created, so each
-- token records its device. Tokens created before this column existed keep
-- NULL: they stay valid, and the user can revoke them in the security settings.
-- Apply this BEFORE the Web release that reads the column (docs/deployment.md).
-- 前進のみ・再実行可能に書く。
ALTER TABLE "GitAccessToken" SET (schema_locked = false);

ALTER TABLE "GitAccessToken" ADD COLUMN IF NOT EXISTS "issuedByDeviceId" STRING;

CREATE INDEX IF NOT EXISTS "GitAccessToken_issuedByDeviceId_idx" ON "GitAccessToken" ("issuedByDeviceId");

ALTER TABLE "GitAccessToken" SET (schema_locked = true);
