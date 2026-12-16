-- Lets an account rename a published device. The device keeps publishing its own
-- machine name into "name"; "customName" wins while it is set.
ALTER TABLE "RemoteDevice" SET (schema_locked = false);

ALTER TABLE "RemoteDevice" ADD COLUMN IF NOT EXISTS "customName" STRING;

ALTER TABLE "RemoteDevice" SET (schema_locked = true);
