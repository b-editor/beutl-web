-- Hosted Git repositories can hold either a Beutl project or a shared media
-- folder that projects reference. Beutl Desktop lists only projects as projects,
-- so each repository records its kind. The table is schema-locked, so open it
-- for this additive column and restore the lock.
ALTER TABLE "GitRepository" SET (schema_locked = false);

ALTER TABLE "GitRepository" ADD COLUMN IF NOT EXISTS "kind" STRING NOT NULL DEFAULT 'project';

ALTER TABLE "GitRepository" SET (schema_locked = true);
