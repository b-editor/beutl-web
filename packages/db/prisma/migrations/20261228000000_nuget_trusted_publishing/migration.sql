-- NuGet Trusted Publishing: the GitHub Actions workflows that may exchange an
-- OIDC token for a short-lived push key, and the origin of each such key.
-- Apply this BEFORE the NuGet and Web releases that read it (docs/deployment.md).
-- 前進のみ・再実行可能に書く。
ALTER TABLE "User" SET (schema_locked = false);
ALTER TABLE "NugetToken" SET (schema_locked = false);

CREATE TABLE IF NOT EXISTS "NugetTrustedPublisher" (
    "id" STRING NOT NULL,
    "userId" STRING NOT NULL,
    "repositoryOwner" STRING NOT NULL,
    "repository" STRING NOT NULL,
    "workflow" STRING NOT NULL,
    "environment" STRING,
    "packageIds" STRING[] DEFAULT ARRAY[]::STRING[],
    "repositoryOwnerId" STRING,
    "repositoryId" STRING,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "NugetTrustedPublisher_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "NugetTrustedPublisher_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "NugetTrustedPublisher" SET (schema_locked = false);
CREATE INDEX IF NOT EXISTS "NugetTrustedPublisher_userId_idx" ON "NugetTrustedPublisher" ("userId");

ALTER TABLE "NugetToken" ADD COLUMN IF NOT EXISTS "trustedPublisherId" STRING;
ALTER TABLE "NugetToken" ADD COLUMN IF NOT EXISTS "oidcTokenId" STRING;
CREATE UNIQUE INDEX IF NOT EXISTS "NugetToken_oidcTokenId_key" ON "NugetToken" ("oidcTokenId");
CREATE INDEX IF NOT EXISTS "NugetToken_trustedPublisherId_idx" ON "NugetToken" ("trustedPublisherId");
ALTER TABLE "NugetToken" ADD CONSTRAINT IF NOT EXISTS "NugetToken_trustedPublisherId_fkey" FOREIGN KEY ("trustedPublisherId") REFERENCES "NugetTrustedPublisher"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "User" SET (schema_locked = true);
ALTER TABLE "NugetToken" SET (schema_locked = true);
ALTER TABLE "NugetTrustedPublisher" SET (schema_locked = true);
