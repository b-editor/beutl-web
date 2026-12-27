import { countFilesByUserId, storedMimeType, sumFileSizeByUserId } from "../file";
import { lockStorageAccount, sumGitCommittedBytes, sumGitReservedBytes } from "../git-storage";
import { getDb } from "../provider";
import { resolveStorageQuota } from "../storage-quota";
import { startRetryableTransaction, type PrismaTransaction } from "../transaction";
import {
  DEDICATED_STORAGE_TRANSACTION,
  DEDICATED_STORAGE_WRITE_LEASE_MILLISECONDS,
  insertStorageUpload,
} from "./shared";

/** Reserve a dedicated artifact's bytes and file slot before its R2 put. */
export async function createDedicatedStorageReservation({
  userId,
  id,
  objectKey,
  name,
  mimeType,
  size,
  quotaBytes,
  fileCountLimit,
  prisma,
}: {
  userId: string;
  id: string;
  objectKey: string;
  name: string;
  mimeType: string;
  size: bigint;
  quotaBytes: bigint;
  fileCountLimit: number;
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    await lockStorageAccount(userId, tx);
    const creationLeaseToken = crypto.randomUUID();
    const creationLeaseUntil = new Date(Date.now() + DEDICATED_STORAGE_WRITE_LEASE_MILLISECONDS);
    const [stored, reserved, files, activeUploads] = await Promise.all([
      tx.file.aggregate({ where: { userId }, _sum: { size: true } } as never),
      tx.storageUpload.aggregate({
        where: { userId, completedFileId: null },
        _sum: { size: true },
      } as never),
      tx.file.count({ where: { userId } } as never),
      tx.storageUpload.count({
        where: { userId, completedFileId: null, abandonedAt: null },
      } as never),
    ]);
    const total =
      BigInt(stored._sum?.size ?? 0) +
      BigInt(reserved._sum?.size ?? 0) +
      (await sumGitReservedBytes(userId, tx)) +
      (await sumGitCommittedBytes(userId, tx)) +
      size;
    if (total > quotaBytes) return { kind: "overQuota" as const };
    if (files + activeUploads >= fileCountLimit) return { kind: "tooManyFiles" as const };
    const reservation = await insertStorageUpload({
      userId,
      id,
      objectKey,
      reservationKind: "dedicated",
      uploadId: null,
      name,
      mimeType,
      size,
      partSize: 0,
      startState: "dedicated",
      creationLeaseUntil,
      creationLeaseToken,
      completionState: "completing",
      completionLeaseUntil: creationLeaseUntil,
      completionLeaseToken: creationLeaseToken,
      prisma: tx,
    });
    // Keep a physical cleanup receipt alongside the quota row. If the process
    // dies after R2 accepts the put but before File commit, the reconciler can
    // remove the object and the stale reservation can be collected safely.
    await tx.storageObjectCleanup.create({
      data: {
        objectKey,
        leaseToken: null,
        state: "writing",
        notBefore: new Date(Date.now() + 15 * 60_000),
      },
    } as never);
    return { kind: "reserved" as const, reservation };
  };
  return prisma ? run(prisma) : startRetryableTransaction(run);
}

export async function renewDedicatedStorageReservation({
  id,
  userId,
  objectKey,
  leaseToken,
  expectedLeaseUntil,
  leaseUntil,
  now = new Date(),
  prisma,
}: {
  id: string;
  userId: string;
  objectKey: string;
  leaseToken: string;
  expectedLeaseUntil: Date;
  leaseUntil: Date;
  now?: Date;
  prisma?: PrismaTransaction;
}) {
  if (leaseUntil.getTime() <= now.getTime()) {
    throw new RangeError("Dedicated storage write lease must expire in the future");
  }
  const db = prisma ?? (await getDb());
  const renewed = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      objectKey,
      reservationKind: "dedicated",
      startState: "dedicated",
      completedFileId: null,
      abandonedAt: null,
      creationLeaseToken: leaseToken,
      creationLeaseUntil: expectedLeaseUntil,
      completionState: "completing",
      completionLeaseToken: leaseToken,
      completionLeaseUntil: expectedLeaseUntil,
    },
    data: {
      creationLeaseUntil: leaseUntil,
      completionLeaseUntil: leaseUntil,
      lastActivityAt: now,
    },
  } as never);
  return renewed.count === 1;
}

// A part is about to be sent (or a dedicated write is still being renewed):
// the upload is not abandoned, whatever its age. The stale sweep measures
// idleness from this, falling back to createdAt for a row that never saw a
// part, and its claim compares the value it listed, so a touch that lands
// first defeats the claim and a claim that lands first fails this touch.
export async function touchStorageUploadActivity({
  id,
  userId,
  now = new Date(),
  prisma,
}: {
  id: string;
  userId: string;
  now?: Date;
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  const db = prisma ?? (await getDb());
  const touched = await db.storageUpload.updateMany({
    where: { id, userId, completedFileId: null, abandonedAt: null },
    data: { lastActivityAt: now },
  } as never);
  return touched.count === 1;
}

export async function recordDedicatedStorageWriteUnknown({
  id,
  userId,
  objectKey,
  leaseToken,
  expectedLeaseUntil,
  now = new Date(),
  prisma,
}: {
  id: string;
  userId: string;
  objectKey: string;
  leaseToken: string;
  expectedLeaseUntil: Date;
  now?: Date;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const updated = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      objectKey,
      reservationKind: "dedicated",
      startState: "dedicated",
      completedFileId: null,
      abandonedAt: null,
      creationLeaseToken: leaseToken,
      creationLeaseUntil: expectedLeaseUntil,
      completionState: "completing",
      completionLeaseToken: leaseToken,
      completionLeaseUntil: expectedLeaseUntil,
    },
    data: {
      completionState: "unknown",
      completionInterventionAt: now,
      completionLastError: "Dedicated object write exceeded its local deadline",
      completionAttempts: { increment: 1 },
      completionRevision: { increment: 1 },
      completionLeaseUntil: null,
      completionLeaseToken: null,
    },
  } as never);
  return updated.count === 1;
}

/** Persist unknown completion using the immutable lease token when a renewal
 * started before the deadline settles after the caller's lease snapshot. */
export async function recordDedicatedStorageWriteUnknownByLeaseToken({
  id,
  userId,
  objectKey,
  leaseToken,
  now = new Date(),
  prisma,
}: {
  id: string;
  userId: string;
  objectKey: string;
  leaseToken: string;
  now?: Date;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const updated = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      objectKey,
      reservationKind: "dedicated",
      startState: "dedicated",
      completedFileId: null,
      abandonedAt: null,
      creationLeaseToken: leaseToken,
      completionState: "completing",
      completionLeaseToken: leaseToken,
    },
    data: {
      completionState: "unknown",
      completionInterventionAt: now,
      completionLastError: "Dedicated object write exceeded its local deadline",
      completionAttempts: { increment: 1 },
      completionRevision: { increment: 1 },
      completionLeaseUntil: null,
      completionLeaseToken: null,
    },
  } as never);
  return updated.count === 1;
}

/** Consume a dedicated reservation and create its File in one transaction. */
export async function commitDedicatedStorageReservation({
  id,
  userId,
  objectKey,
  fileId,
  sha256,
  leaseToken,
  publish,
  prisma,
}: {
  id: string;
  userId: string;
  objectKey: string;
  fileId?: string;
  sha256?: string;
  leaseToken?: string;
  publish?: (
    tx: PrismaTransaction,
    file: { id: string; objectKey: string; size: bigint },
  ) => Promise<void>;
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    const reservation = await tx.storageUpload.findFirst({
      where: { id, userId, objectKey, reservationKind: "dedicated", startState: "dedicated" },
    } as never);
    if (!reservation) {
      const existing = await tx.file.findFirst({
        where: { userId, objectKey },
      } as never);
      if (existing && publish) await publish(tx, existing);
      return existing
        ? { kind: "created" as const, record: existing }
        : { kind: "changed" as const };
    }
    if (reservation.completedFileId) {
      const existing = await tx.file.findFirst({
        where: { id: reservation.completedFileId, userId },
      } as never);
      // completedFileId and publication commit in the same transaction below.
      // A replay after a lost response must return that receipt only: invoking
      // publish again could overwrite a newer icon/release pointer with this
      // stale file and retire the newer publication.
      return existing
        ? { kind: "created" as const, record: existing }
        : { kind: "changed" as const };
    }
    if (
      reservation.abandonedAt ||
      (leaseToken !== undefined && reservation.creationLeaseToken !== leaseToken)
    )
      return { kind: "changed" as const };
    await lockStorageAccount(userId, tx);
    // The plan may have lapsed or been held since the reservation was taken.
    // Read the quota again here, as the multipart finalizer does, and refuse
    // what no longer fits; the caller releases the reservation, which queues
    // the object it already wrote for cleanup.
    const [quota, stored, files, gitReserved] = await Promise.all([
      resolveStorageQuota({ userId, prisma: tx }),
      sumFileSizeByUserId({ userId, prisma: tx }),
      countFilesByUserId({ userId, prisma: tx }),
      sumGitReservedBytes(userId, tx),
    ]);
    if (stored + gitReserved + BigInt(reservation.size) > BigInt(quota.quotaBytes)) {
      return { kind: "overQuota" as const };
    }
    if (files >= quota.fileCountLimit) {
      return { kind: "tooManyFiles" as const };
    }
    const created = await tx.file.create({
      data: {
        id: fileId,
        objectKey: reservation.objectKey,
        name: reservation.name,
        size: reservation.size,
        mimeType: storedMimeType(reservation.mimeType),
        userId: reservation.userId,
        // Developer artifacts are owned by a package or release rather than
        // listed in the user's storage.
        visibility: "DEDICATED",
        ...(sha256 ? { sha256 } : {}),
      },
    } as never);
    if (publish) await publish(tx, created);
    const consumed = await tx.storageUpload.updateMany({
      where: {
        id,
        userId,
        objectKey,
        reservationKind: "dedicated",
        startState: "dedicated",
        completedFileId: null,
        abandonedAt: null,
        ...(leaseToken === undefined ? {} : { creationLeaseToken: leaseToken }),
      },
      data: {
        completedFileId: created.id,
        completionState: "settled",
        completionInterventionAt: null,
        completionLastError: null,
        creationLeaseUntil: null,
        creationLeaseToken: null,
        completionLeaseUntil: null,
        completionLeaseToken: null,
      },
    } as never);
    if (consumed.count !== 1)
      throw new Error("Dedicated storage reservation changed before commit");
    await tx.storageObjectCleanup.deleteMany({
      where: { objectKey, state: "writing", leaseToken: null },
    } as never);
    return { kind: "created" as const, record: created };
  };
  return prisma ? run(prisma) : startRetryableTransaction(run, DEDICATED_STORAGE_TRANSACTION);
}

/** Mark a failed dedicated write for durable remote cleanup and release its slot. */
export async function releaseDedicatedStorageReservation({
  id,
  userId,
  objectKey,
  leaseToken,
  expectedLeaseUntil,
  now = new Date(),
  prisma,
}: {
  id: string;
  userId: string;
  objectKey: string;
  leaseToken?: string;
  expectedLeaseUntil?: Date;
  now?: Date;
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    const updated = await tx.storageUpload.updateMany({
      where: {
        id,
        userId,
        objectKey,
        reservationKind: "dedicated",
        startState: "dedicated",
        completedFileId: null,
        abandonedAt: null,
        ...(leaseToken === undefined ? {} : { creationLeaseToken: leaseToken }),
        ...(expectedLeaseUntil === undefined ? {} : { creationLeaseUntil: expectedLeaseUntil }),
      },
      data: {
        abandonedAt: now,
        completionState: "idle",
        completionInterventionAt: null,
        creationLeaseUntil: null,
        creationLeaseToken: null,
        completionLeaseUntil: null,
        completionLeaseToken: null,
      },
    } as never);
    if (updated.count === 0) return false;
    await tx.storageObjectCleanup.createMany({
      data: [{ objectKey, leaseToken: null, state: "cleanup", notBefore: now }],
      skipDuplicates: true,
    } as never);
    await tx.storageObjectCleanup.updateMany({
      where: { objectKey, leaseToken: null },
      data: { state: "cleanup", notBefore: now },
    } as never);
    return true;
  };
  return prisma ? run(prisma) : startRetryableTransaction(run, DEDICATED_STORAGE_TRANSACTION);
}

/** A provider put that settles after the request stopped waiting must recreate
 * the cleanup receipt even if account deletion already cascaded the user row. */
export async function recordLateDedicatedStorageWriteResult({
  id,
  userId,
  objectKey,
  now = new Date(),
  prisma,
}: {
  id: string;
  userId: string;
  objectKey: string;
  now?: Date;
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    const liveFile = await tx.file.findFirst({
      where: { userId, objectKey },
      select: { id: true },
    } as never);
    if (liveFile) return { kind: "settled" as const };

    await tx.storageUpload.updateMany({
      where: {
        id,
        userId,
        objectKey,
        reservationKind: "dedicated",
        completedFileId: null,
        abandonedAt: null,
      },
      data: {
        abandonedAt: now,
        completionState: "idle",
        completionInterventionAt: null,
        completionLeaseUntil: null,
        completionLeaseToken: null,
        creationLeaseUntil: null,
        creationLeaseToken: null,
      },
    } as never);
    await tx.storageObjectCleanup.createMany({
      data: [
        {
          objectKey,
          leaseToken: null,
          state: "cleanup",
          notBefore: now,
        },
      ],
      skipDuplicates: true,
    } as never);
    const updated = await tx.storageObjectCleanup.updateMany({
      where: { objectKey, leaseToken: null },
      data: { state: "cleanup", notBefore: now },
    } as never);
    if (updated.count !== 1) {
      throw new Error(`Dedicated late-write cleanup ${objectKey} is already leased`);
    }
    return { kind: "cleanup" as const };
  };
  return prisma ? run(prisma) : startRetryableTransaction(run, DEDICATED_STORAGE_TRANSACTION);
}
