import { getDb } from "./provider";
import { startTransaction, type PrismaTransaction } from "./transaction";
import { STORAGE_MULTIPART_SETTLEMENT_GRACE_MILLISECONDS } from "./storage-multipart-cleanup";

// The outbox of stored objects to delete. A row is written before the remote
// put ("writing") or together with the deletion of its File ("cleanup"), so an
// object can never be left behind without a record of it.

export class StorageCleanupBusyError extends Error {
  readonly objectKeys: string[];

  constructor(objectKeys: string[]) {
    super("Storage cleanup is currently leased by another operation");
    this.name = "StorageCleanupBusyError";
    this.objectKeys = objectKeys;
  }
}

async function findStorageCleanupForMutation(tx: PrismaTransaction, objectKey: string) {
  const row = await tx.storageObjectCleanup.findFirst({
    where: { objectKey },
    select: { objectKey: true, leaseToken: true, notBefore: true },
  });
  // A lease token means a cleaner owns the remote side effect, even after its
  // deadline. Only the cleanup claimant may replace an expired token; writers
  // must wait for that claimant to finish or they could publish a new object
  // while the old cleaner is still deleting the same key.
  if (row?.leaseToken) {
    throw new StorageCleanupBusyError([objectKey]);
  }
  return row;
}

export async function registerStorageCleanup({
  objectKey,
  state = "writing",
  notBefore,
  prisma,
}: {
  objectKey: string;
  state?: "writing" | "cleanup";
  notBefore: Date;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const existing = await findStorageCleanupForMutation(db, objectKey);
  if (existing) {
    const updated = await db.storageObjectCleanup.updateMany({
      where: { objectKey, leaseToken: existing.leaseToken },
      data: { state, notBefore, leaseToken: null },
    });
    if (updated.count !== 1) {
      throw new StorageCleanupBusyError([objectKey]);
    }
    return await db.storageObjectCleanup.findFirst({ where: { objectKey } });
  }
  return await db.storageObjectCleanup.create({
    data: { objectKey, state, notBefore, leaseToken: null },
  });
}

// A cleanup claim may perform two remote storage operations and then a
// transactional database finalization. Keep the row leased for the duration
// of the longest expected remote operation so concurrent sweepers cannot both
// act on the same object; an expired lease remains eligible for retry.
const STORAGE_CLEANUP_LEASE_MILLISECONDS = 5 * 60 * 1000;

type StorageCleanupClaim = {
  objectKey: string;
  leaseToken: string;
  notBefore: Date;
};

export async function claimStorageCleanupForDeletion({
  objectKey,
  state,
  notBefore,
  now,
  leaseToken = null,
  prisma,
}: {
  objectKey: string;
  state: string;
  notBefore: Date;
  now: Date;
  leaseToken?: string | null;
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    // A dedicated artifact reservation owns this object key while its R2 put
    // is in flight. Do not claim the cleanup row during that interval: a slow
    // provider call could otherwise be followed by a File commit pointing at
    // an object the sweeper already deleted. Once the reservation is marked
    // abandoned, the check no longer matches and cleanup may proceed.
    const dedicatedReservation = await tx.storageUpload.findFirst({
      where: {
        objectKey,
        reservationKind: "dedicated",
        startState: "dedicated",
        completedFileId: null,
        abandonedAt: null,
      },
      select: {
        id: true,
        userId: true,
        creationLeaseUntil: true,
        creationLeaseToken: true,
        completionState: true,
        completionRevision: true,
      },
    } as never);
    if (dedicatedReservation) {
      if (
        dedicatedReservation.creationLeaseUntil === null ||
        dedicatedReservation.creationLeaseUntil.getTime() <= now.getTime()
      ) {
        const expired = await tx.storageUpload.updateMany({
          where: {
            id: dedicatedReservation.id,
            userId: dedicatedReservation.userId,
            objectKey,
            reservationKind: "dedicated",
            startState: "dedicated",
            completedFileId: null,
            abandonedAt: null,
            creationLeaseUntil: dedicatedReservation.creationLeaseUntil,
            creationLeaseToken: dedicatedReservation.creationLeaseToken,
            completionState: dedicatedReservation.completionState,
            completionRevision: dedicatedReservation.completionRevision,
          },
          data: {
            abandonedAt: now,
            completionState: "idle",
            completionInterventionAt: null,
            completionLeaseUntil: null,
            completionLeaseToken: null,
            creationLeaseUntil: null,
            creationLeaseToken: null,
            completionRevision: { increment: 1 },
          },
        } as never);
        if (expired.count !== 1) {
          return { claimed: false as const, shouldDeleteObject: false as const };
        }
        await tx.storageObjectCleanup.updateMany({
          where: { objectKey, state, notBefore, leaseToken },
          data: { state: "cleanup", leaseToken: null },
        });
        return { claimed: false as const, shouldDeleteObject: false as const };
      }
      const deferredUntil = new Date(
        Math.max(
          notBefore.getTime(),
          now.getTime() + STORAGE_MULTIPART_SETTLEMENT_GRACE_MILLISECONDS,
        ),
      );
      await tx.storageObjectCleanup.updateMany({
        where: { objectKey, state, notBefore, leaseToken },
        data: { state: "writing", leaseToken: null, notBefore: deferredUntil },
      });
      return { claimed: false as const, shouldDeleteObject: false as const };
    }
    const multipartPending = await tx.storageMultipartCleanup.findFirst({
      where: { objectKey, status: { in: ["pending", "processing", "retry", "intervention"] } },
      orderBy: { notBefore: "desc" },
      select: { notBefore: true },
    });
    if (multipartPending) {
      const deferredUntil = new Date(
        Math.max(
          notBefore.getTime(),
          now.getTime() + STORAGE_MULTIPART_SETTLEMENT_GRACE_MILLISECONDS,
          multipartPending.notBefore.getTime() + STORAGE_MULTIPART_SETTLEMENT_GRACE_MILLISECONDS,
        ),
      );
      await tx.storageObjectCleanup.updateMany({
        where: { objectKey, state, notBefore, leaseToken },
        data: {
          state: "cleanup",
          leaseToken: null,
          notBefore: deferredUntil,
        },
      });
      return { claimed: false as const, shouldDeleteObject: false as const };
    }
    const nextLeaseToken = crypto.randomUUID();
    const result = await tx.storageObjectCleanup.updateMany({
      where: {
        objectKey,
        state,
        notBefore,
        leaseToken,
      },
      data: {
        state: "cleanup",
        notBefore: new Date(now.getTime() + STORAGE_CLEANUP_LEASE_MILLISECONDS),
        leaseToken: nextLeaseToken,
      },
    });
    if (result.count !== 1) {
      return { claimed: false as const, shouldDeleteObject: false as const };
    }

    const cleanup = await tx.storageObjectCleanup.findFirst({
      where: { objectKey },
      select: { objectKey: true, leaseToken: true, notBefore: true },
    });
    if (!cleanup || cleanup.leaseToken !== nextLeaseToken) {
      return { claimed: false as const, shouldDeleteObject: false as const };
    }
    // Never delete a key that a live File owns: the write that this row
    // guarded has been committed since, so the row is what goes away.
    const liveFile = await tx.file.findFirst({ where: { objectKey }, select: { id: true } });
    if (liveFile) {
      const dropped = await tx.storageObjectCleanup.deleteMany({
        where: { objectKey, leaseToken: nextLeaseToken },
      });
      if (dropped.count !== 1) {
        throw new Error(`Storage cleanup ${objectKey} claim changed before preserving a live File`);
      }
      return { claimed: true as const, shouldDeleteObject: false as const };
    }
    const claimedCleanup: StorageCleanupClaim = {
      objectKey: cleanup.objectKey,
      leaseToken: nextLeaseToken,
      notBefore: cleanup.notBefore,
    };
    return {
      claimed: true as const,
      shouldDeleteObject: true as const,
      cleanup: claimedCleanup,
    };
  };

  if (prisma) return await run(prisma);
  return await startTransaction(run);
}

export async function deleteStorageCleanup({
  objectKey,
  prisma,
}: {
  objectKey: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  await findStorageCleanupForMutation(db, objectKey);
  await db.storageObjectCleanup.deleteMany({
    where: { objectKey, leaseToken: null },
  });
}

export async function finalizeStorageCleanup({
  objectKey,
  leaseToken,
  prisma,
}: {
  objectKey: string;
  leaseToken: string;
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    const finalized = await tx.storageObjectCleanup.deleteMany({
      where: { objectKey, leaseToken },
    });
    if (finalized.count !== 1) return false;
    // A failed dedicated artifact write leaves a tombstoned quota reservation
    // beside this outbox. Once the remote delete is acknowledged, remove only
    // that exact abandoned reservation so bytes and slots become available;
    // an active reservation is never touched by object cleanup.
    await tx.storageUpload.deleteMany({
      where: {
        objectKey,
        reservationKind: "dedicated",
        completedFileId: null,
        abandonedAt: { not: null },
      },
    } as never);
    return true;
  };

  return prisma ? await run(prisma) : await startTransaction(run);
}

export async function listDueStorageCleanups({
  now,
  limit = 100,
  prisma,
}: {
  now: Date;
  limit?: number;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return await db.storageObjectCleanup.findMany({
    where: { notBefore: { lte: now } },
    orderBy: { notBefore: "asc" },
    take: limit,
  });
}
