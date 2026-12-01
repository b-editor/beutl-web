-- Settings sync documents for the desktop app. "User" may be schema-locked, so
-- open it while the referencing table is created and restore the lock after.
-- The primary key also serves the per-user listing, so no other index is needed.
ALTER TABLE "User" SET (schema_locked = false);

CREATE TABLE "SettingsSyncDocument" (
    "userId" STRING NOT NULL,
    "name" STRING NOT NULL,
    "revision" INT4 NOT NULL,
    "content" STRING NOT NULL,
    "size" INT4 NOT NULL,
    "deviceName" STRING,
    "clientVersion" STRING,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SettingsSyncDocument_pkey" PRIMARY KEY ("userId","name"),
    CONSTRAINT "SettingsSyncDocument_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "User" SET (schema_locked = true);
ALTER TABLE "SettingsSyncDocument" SET (schema_locked = true);
