import {
  claimStorageCleanupForDeletion,
  finalizeStorageCleanup,
  listDueStorageCleanups,
} from "@beutl/db";
import { getR2Bucket } from "./r2-provider";

async function deleteStoredObject(objectKey: string): Promise<void> {
  const bucket = getR2Bucket();
  if (!bucket.delete) {
    throw new Error("The configured R2 bucket does not support deletion.");
  }
  await bucket.delete(objectKey);
}

/** Deletes the stored objects whose cleanup is due, one claimed row at a time. */
export async function reconcileStorageCleanups(now = new Date()) {
  const cleanups = await listDueStorageCleanups({ now });
  let deleted = 0;
  let errors = 0;
  for (const cleanup of cleanups) {
    try {
      const claim = await claimStorageCleanupForDeletion({
        objectKey: cleanup.objectKey,
        state: cleanup.state,
        notBefore: cleanup.notBefore,
        now,
        leaseToken: cleanup.leaseToken,
      });
      if (!claim.claimed) continue;
      if (!claim.shouldDeleteObject) continue;
      const claimedCleanup = claim.cleanup;
      // Multipart handles have their own detached abort-only outbox. This row
      // owns only object deletion, so it cannot erase a newer winner that reused
      // the same key while an older handle waited for retry.
      await deleteStoredObject(claimedCleanup.objectKey);
      const finalized = await finalizeStorageCleanup({
        objectKey: claimedCleanup.objectKey,
        leaseToken: claimedCleanup.leaseToken,
      });
      if (!finalized) {
        throw new Error(
          `Storage cleanup ${claimedCleanup.objectKey} lost its claim before finalization`,
        );
      }
      deleted++;
    } catch (error) {
      errors++;
      console.error(`Failed to clean up stored object ${cleanup.objectKey}`, error);
    }
  }
  return { inspected: cleanups.length, deleted, errors };
}
