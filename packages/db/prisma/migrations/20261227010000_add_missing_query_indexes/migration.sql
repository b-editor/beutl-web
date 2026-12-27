-- Add secondary indexes for frequent foreign-key and listing queries.
-- 前進のみ・再実行可能に書く。

ALTER TABLE "GitAccessToken" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "GitAccessToken_ownerId_revokedAt_idx" ON "GitAccessToken" ("ownerId", "revokedAt");
ALTER TABLE "GitAccessToken" SET (schema_locked = true);

ALTER TABLE "Account" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "Account_userId_idx" ON "Account" ("userId");
ALTER TABLE "Account" SET (schema_locked = true);

ALTER TABLE "Session" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "Session_userId_idx" ON "Session" ("userId");
ALTER TABLE "Session" SET (schema_locked = true);

ALTER TABLE "Passkey" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "Passkey_userId_idx" ON "Passkey" ("userId");
ALTER TABLE "Passkey" SET (schema_locked = true);

ALTER TABLE "ConfirmationToken" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "ConfirmationToken_userId_purpose_idx" ON "ConfirmationToken" ("userId", "purpose");
ALTER TABLE "ConfirmationToken" SET (schema_locked = true);

ALTER TABLE "Package" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "Package_published_audience_createdAt_idx" ON "Package" ("published", "audience", "createdAt");
ALTER TABLE "Package" SET (schema_locked = true);

ALTER TABLE "PackageCheckoutAttempt" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "PackageCheckoutAttempt_packageId_idx" ON "PackageCheckoutAttempt" ("packageId");
ALTER TABLE "PackageCheckoutAttempt" SET (schema_locked = true);

ALTER TABLE "PackagePricing" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "PackagePricing_packageId_idx" ON "PackagePricing" ("packageId");
ALTER TABLE "PackagePricing" SET (schema_locked = true);

ALTER TABLE "PackageScreenshot" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "PackageScreenshot_fileId_idx" ON "PackageScreenshot" ("fileId");
ALTER TABLE "PackageScreenshot" SET (schema_locked = true);

ALTER TABLE "Release" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "Release_fileId_idx" ON "Release" ("fileId");
ALTER TABLE "Release" SET (schema_locked = true);

ALTER TABLE "NativeAppAuth" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "NativeAppAuth_sessionId_idx" ON "NativeAppAuth" ("sessionId");
CREATE INDEX IF NOT EXISTS "NativeAppAuth_userId_idx" ON "NativeAppAuth" ("userId");
ALTER TABLE "NativeAppAuth" SET (schema_locked = true);
