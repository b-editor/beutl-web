-- Public keys of the devices that take part in remote control. "User" may be
-- schema-locked, so open it while the referencing table is created and restore
-- the lock after. The primary key also serves the per-user listing.
ALTER TABLE "User" SET (schema_locked = false);

CREATE TABLE "RemoteDevice" (
    "userId" STRING NOT NULL,
    "fingerprint" STRING NOT NULL,
    "publicKey" STRING NOT NULL,
    "role" STRING NOT NULL,
    "name" STRING NOT NULL,
    "platform" STRING NOT NULL,
    "version" STRING NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RemoteDevice_pkey" PRIMARY KEY ("userId","fingerprint"),
    CONSTRAINT "RemoteDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "User" SET (schema_locked = true);
ALTER TABLE "RemoteDevice" SET (schema_locked = true);
