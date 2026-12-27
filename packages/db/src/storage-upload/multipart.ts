import { getDb } from "../provider";
import { startRetryableTransaction, type PrismaTransaction } from "../transaction";
import {
  insertStorageUpload,
  scheduleDelayedObjectCleanup,
  withCompletionFields,
  type StorageUploadAbandonExpectation,
  type StorageUploadGenerationExpectation,
} from "./shared";

/** Persist a cancellation tombstone for an upload that never reached storage. */
export async function createStorageUploadCancellationTombstone({
  userId,
  id,
  now,
  prisma,
}: {
  userId: string;
  id: string;
  now: Date;
  prisma?: PrismaTransaction;
}) {
  return insertStorageUpload({
    userId,
    id,
    objectKey: "",
    uploadId: "",
    name: "",
    mimeType: "application/octet-stream",
    size: BigInt(0),
    partSize: 5 * 1024 * 1024,
    abandonedAt: now,
    startState: "active",
    prisma,
  });
}

/** Claim a durable intent for remote creation. Exactly one caller wins. */
export async function claimStorageUploadCreation({
  id,
  userId,
  now,
  leaseUntil,
  leaseToken,
  prisma,
}: {
  id: string;
  userId: string;
  now: Date;
  leaseUntil: Date;
  leaseToken: string;
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  const db = prisma ?? (await getDb());
  const result = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      uploadId: null,
      abandonedAt: null,
      OR: [{ startState: "intent" }, { startState: "creating", creationLeaseUntil: { lte: now } }],
    },
    data: {
      startState: "creating",
      creationLeaseUntil: leaseUntil,
      creationLeaseToken: leaseToken,
    },
  });
  return result.count > 0;
}

/** Attach the exact remote handle only while this creator's lease is current. */
export async function attachStorageUploadRemote({
  id,
  userId,
  uploadId,
  leaseToken,
  prisma,
}: {
  id: string;
  userId: string;
  uploadId: string;
  leaseToken: string;
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  const db = prisma ?? (await getDb());
  const result = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      uploadId: null,
      startState: "creating",
      abandonedAt: null,
      creationLeaseToken: leaseToken,
    },
    data: { uploadId, startState: "active", creationLeaseUntil: null, creationLeaseToken: null },
  });
  return result.count > 0;
}

/** Publish a durable completion fence before calling the remote provider. */
export async function claimStorageUploadCompletion({
  id,
  userId,
  now,
  leaseUntil,
  leaseToken,
  expected,
  prisma,
}: {
  id: string;
  userId: string;
  now: Date;
  leaseUntil: Date;
  leaseToken: string;
  expected: StorageUploadGenerationExpectation;
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  if (leaseToken.length === 0 || leaseUntil.getTime() <= now.getTime()) {
    throw new RangeError("Storage completion lease must expire in the future");
  }
  if (!["idle", "resumed"].includes(expected.completionState)) {
    return false;
  }
  if (
    expected.completionState === "resumed" &&
    (expected.completionRetryNotBefore === null ||
      expected.completionRetryNotBefore.getTime() <= now.getTime())
  ) {
    return false;
  }
  const db = prisma ?? (await getDb());
  const result = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      ...(expected.reservationKind !== undefined
        ? { reservationKind: expected.reservationKind }
        : {}),
      completedFileId: null,
      abandonedAt: null,
      createdAt: expected.createdAt,
      objectKey: expected.objectKey,
      uploadId: expected.uploadId,
      name: expected.name,
      mimeType: expected.mimeType,
      size: expected.size,
      partSize: expected.partSize,
      startState: expected.startState,
      creationLeaseUntil: expected.creationLeaseUntil,
      creationLeaseToken: expected.creationLeaseToken,
      completionState: expected.completionState,
      completionRetryNotBefore: expected.completionRetryNotBefore,
      ...(expected.unknownProbeLeaseToken !== undefined
        ? {
            unknownProbeLeaseToken: expected.unknownProbeLeaseToken,
            unknownProbeNotBefore: expected.unknownProbeNotBefore,
          }
        : {}),
      completionLeaseUntil: null,
      completionLeaseToken: null,
      completionRevision: expected.completionRevision,
      cleanupLeaseUntil: null,
      cleanupLeaseToken: null,
    },
    data: {
      completionState: "completing",
      completionLeaseUntil: leaseUntil,
      completionLeaseToken: leaseToken,
      completionRetryNotBefore: null,
      unknownProbeNotBefore: null,
      unknownProbeLeaseToken: null,
    },
  } as never);
  return result.count === 1;
}

/** Extend an in-flight completion fence while the provider call is running. */
export async function renewStorageUploadCompletion({
  id,
  userId,
  now,
  leaseUntil,
  leaseToken,
  expected,
  prisma,
}: {
  id: string;
  userId: string;
  now: Date;
  leaseUntil: Date;
  leaseToken: string;
  expected: StorageUploadGenerationExpectation;
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  if (leaseUntil.getTime() <= now.getTime()) {
    throw new RangeError("Storage completion lease must expire in the future");
  }
  const db = prisma ?? (await getDb());
  const result = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      ...(expected.reservationKind !== undefined
        ? { reservationKind: expected.reservationKind }
        : {}),
      completedFileId: null,
      abandonedAt: null,
      createdAt: expected.createdAt,
      objectKey: expected.objectKey,
      uploadId: expected.uploadId,
      name: expected.name,
      mimeType: expected.mimeType,
      size: expected.size,
      partSize: expected.partSize,
      startState: expected.startState,
      creationLeaseUntil: expected.creationLeaseUntil,
      creationLeaseToken: expected.creationLeaseToken,
      completionState: "completing",
      completionLeaseToken: leaseToken,
      completionLeaseUntil: expected.completionLeaseUntil,
      completionRevision: expected.completionRevision,
      completionRetryNotBefore: expected.completionRetryNotBefore,
    },
    data: { completionLeaseUntil: leaseUntil },
  } as never);
  return result.count === 1;
}

const STORAGE_UPLOAD_COMPLETION_MAX_ATTEMPTS = 3;

/** Persist an ambiguous provider outcome; after a bounded number of attempts stop automatic retries. */
export async function recordStorageUploadCompletionFailure({
  id,
  userId,
  leaseToken,
  expected,
  error,
  now,
  maxAttempts = STORAGE_UPLOAD_COMPLETION_MAX_ATTEMPTS,
  prisma,
}: {
  id: string;
  userId: string;
  leaseToken: string;
  expected: StorageUploadGenerationExpectation;
  error: string;
  now: Date;
  maxAttempts?: number;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const generation = {
    id,
    userId,
    ...(expected.reservationKind !== undefined
      ? { reservationKind: expected.reservationKind }
      : {}),
    completedFileId: null,
    abandonedAt: null,
    createdAt: expected.createdAt,
    objectKey: expected.objectKey,
    uploadId: expected.uploadId,
    name: expected.name,
    mimeType: expected.mimeType,
    size: expected.size,
    partSize: expected.partSize,
    startState: expected.startState,
    creationLeaseUntil: expected.creationLeaseUntil,
    creationLeaseToken: expected.creationLeaseToken,
    completionState: "completing",
    completionLeaseToken: leaseToken,
    completionLeaseUntil: expected.completionLeaseUntil,
    completionRevision: expected.completionRevision,
    completionRetryNotBefore: expected.completionRetryNotBefore,
    ...(expected.unknownProbeLeaseToken !== undefined
      ? {
          unknownProbeLeaseToken: expected.unknownProbeLeaseToken,
          unknownProbeNotBefore: expected.unknownProbeNotBefore,
        }
      : {}),
  } as const;
  const current = await db.storageUpload.findFirst({ where: generation } as never);
  if (!current) return { status: "lost" as const };
  const attempts =
    (current as typeof current & { completionAttempts?: number }).completionAttempts ?? 0;
  const nextAttempts = attempts + 1;
  const intervene = nextAttempts >= maxAttempts;
  const updated = await db.storageUpload.updateMany({
    where: generation,
    data: {
      completionAttempts: nextAttempts,
      completionLastError: error.slice(0, 2000),
      completionState: intervene ? "intervention" : "retry",
      completionInterventionAt: intervene ? now : null,
      completionRetryNotBefore: intervene ? null : new Date(now.getTime() + 15 * 60_000),
      completionLeaseUntil: null,
      completionLeaseToken: null,
      completionRevision: { increment: 1 },
    },
  } as never);
  return updated.count === 1
    ? { status: intervene ? ("intervention" as const) : ("retry" as const), attempts: nextAttempts }
    : { status: "lost" as const };
}

/**
 * Persist an outcome that cannot be retried because the provider call may
 * still commit after this runtime stopped waiting (for example, a deadline
 * timeout). The row remains operator-visible but never authorizes another
 * provider completion.
 */
export async function recordStorageUploadCompletionUnknown({
  id,
  userId,
  leaseToken,
  expected,
  error,
  now,
  prisma,
}: {
  id: string;
  userId: string;
  leaseToken: string;
  expected: StorageUploadGenerationExpectation;
  error: string;
  now: Date;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const generation = {
    id,
    userId,
    completedFileId: null,
    abandonedAt: null,
    createdAt: expected.createdAt,
    objectKey: expected.objectKey,
    uploadId: expected.uploadId,
    name: expected.name,
    mimeType: expected.mimeType,
    size: expected.size,
    partSize: expected.partSize,
    startState: expected.startState,
    creationLeaseUntil: expected.creationLeaseUntil,
    creationLeaseToken: expected.creationLeaseToken,
    completionState: "completing",
    completionLeaseToken: leaseToken,
    completionLeaseUntil: expected.completionLeaseUntil,
    completionRevision: expected.completionRevision,
    completionRetryNotBefore: expected.completionRetryNotBefore,
    ...(expected.unknownProbeLeaseToken !== undefined
      ? {
          unknownProbeLeaseToken: expected.unknownProbeLeaseToken,
          unknownProbeNotBefore: expected.unknownProbeNotBefore,
        }
      : {}),
  } as const;
  const current = await db.storageUpload.findFirst({ where: generation } as never);
  if (!current) return { status: "lost" as const };
  const attempts =
    (current as typeof current & { completionAttempts?: number }).completionAttempts ?? 0;
  const updated = await db.storageUpload.updateMany({
    where: generation,
    data: {
      completionAttempts: attempts + 1,
      completionLastError: error.slice(0, 2000),
      completionState: "unknown",
      completionInterventionAt: now,
      completionRetryNotBefore: null,
      completionLeaseUntil: null,
      completionLeaseToken: null,
      completionRevision: { increment: 1 },
    },
  } as never);
  return updated.count === 1
    ? { status: "unknown" as const, attempts: attempts + 1 }
    : { status: "lost" as const };
}

export async function recordStorageUploadCompletionLateFailure({
  id,
  userId,
  expected,
  expectedInterventionAt,
  error,
  prisma,
}: {
  id: string;
  userId: string;
  expected: StorageUploadGenerationExpectation;
  expectedInterventionAt: Date;
  error: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const updated = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      completedFileId: null,
      abandonedAt: null,
      createdAt: expected.createdAt,
      objectKey: expected.objectKey,
      uploadId: expected.uploadId,
      name: expected.name,
      mimeType: expected.mimeType,
      size: expected.size,
      partSize: expected.partSize,
      startState: expected.startState,
      creationLeaseUntil: expected.creationLeaseUntil,
      creationLeaseToken: expected.creationLeaseToken,
      completionState: "unknown",
      completionInterventionAt: expectedInterventionAt,
      completionLeaseUntil: null,
      completionLeaseToken: null,
      completionRetryNotBefore: expected.completionRetryNotBefore,
      completionRevision: expected.completionRevision,
      cleanupLeaseUntil: null,
      cleanupLeaseToken: null,
    },
    data: {
      completionLastError: error.slice(0, 2000),
      completionRevision: { increment: 1 },
    },
  } as never);
  return updated.count === 1 ? { status: "unknown" as const } : { status: "lost" as const };
}

/** Record a remote handle after the creator's leased attach did not return success. */
export async function recordStorageUploadRemoteAfterAttachFailure({
  id,
  userId,
  uploadId,
  expected,
  prisma,
}: {
  id: string;
  userId: string;
  uploadId: string;
  expected: StorageUploadGenerationExpectation & {
    uploadId: null;
    startState: "creating";
  };
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  const db = prisma ?? (await getDb());
  const result = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      uploadId: null,
      completedFileId: null,
      abandonedAt: null,
      createdAt: expected.createdAt,
      objectKey: expected.objectKey,
      name: expected.name,
      mimeType: expected.mimeType,
      size: expected.size,
      partSize: expected.partSize,
      startState: "creating",
      creationLeaseUntil: expected.creationLeaseUntil,
      creationLeaseToken: expected.creationLeaseToken,
      completionState: expected.completionState,
      completionLeaseUntil: expected.completionLeaseUntil,
      completionLeaseToken: expected.completionLeaseToken,
      completionRevision: expected.completionRevision,
      completionRetryNotBefore: expected.completionRetryNotBefore,
      ...(expected.unknownProbeLeaseToken !== undefined
        ? {
            unknownProbeNotBefore: expected.unknownProbeNotBefore,
            unknownProbeLeaseToken: expected.unknownProbeLeaseToken,
          }
        : {}),
      cleanupLeaseUntil: null,
      cleanupLeaseToken: null,
    },
    data: {
      uploadId,
      startState: "active",
      creationLeaseUntil: null,
      creationLeaseToken: null,
    },
  } as never);
  return result.count > 0;
}

// An upload is only ever reached through its own id together with the user it
// belongs to: the bucket would take parts from anyone who knew the key and the
// upload id, so those are never what a request is trusted on.
export async function findStorageUploadByIdAndUserId({
  id,
  userId,
  prisma,
}: {
  id: string;
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return withCompletionFields(await db.storageUpload.findFirst({ where: { id, userId } }));
}

/** Delete only the exact row snapshot already frozen for remote cleanup. */
export async function deleteClaimedStorageUpload({
  id,
  userId,
  expected,
  prisma,
}: {
  id: string;
  userId: string;
  expected: StorageUploadAbandonExpectation & { abandonedAt: Date };
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  const db = prisma ?? (await getDb());
  const deleted = await db.storageUpload.deleteMany({
    where: {
      id,
      userId,
      completedFileId: null,
      abandonedAt: expected.abandonedAt,
      createdAt: expected.createdAt,
      objectKey: expected.objectKey,
      uploadId: expected.uploadId,
      name: expected.name,
      mimeType: expected.mimeType,
      size: expected.size,
      partSize: expected.partSize,
      startState: expected.startState,
      creationLeaseUntil: expected.creationLeaseUntil,
      creationLeaseToken: expected.creationLeaseToken,
      completionState: expected.completionState,
      completionLeaseUntil: expected.completionLeaseUntil,
      completionLeaseToken: expected.completionLeaseToken,
      completionRevision: expected.completionRevision,
      completionRetryNotBefore: expected.completionRetryNotBefore,
      cleanupLeaseUntil: expected.cleanupLeaseUntil,
      cleanupLeaseToken: expected.cleanupLeaseToken,
    },
  } as never);
  return deleted.count === 1;
}

/**
 * Replace a terminal multipart handle with a delayed object cleanup, then drop
 * only that claimed upload generation. The transaction closes the interval in
 * which an in-flight complete could otherwise publish after all tracking was
 * removed.
 */
export async function settleTerminalClaimedStorageUpload({
  id,
  userId,
  expected,
  now,
  objectCleanupNotBefore,
  prisma,
}: {
  id: string;
  userId: string;
  expected: StorageUploadAbandonExpectation & { abandonedAt: Date };
  now: Date;
  objectCleanupNotBefore: Date;
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  if (objectCleanupNotBefore.getTime() <= now.getTime()) {
    throw new RangeError("Terminal multipart object cleanup must be delayed");
  }

  const run = async (tx: PrismaTransaction): Promise<boolean> => {
    if (
      !(await scheduleDelayedObjectCleanup(tx, {
        objectKey: expected.objectKey,
        now,
        notBefore: objectCleanupNotBefore,
      }))
    )
      return false;

    const deleted = await tx.storageUpload.deleteMany({
      where: {
        id,
        userId,
        completedFileId: null,
        abandonedAt: expected.abandonedAt,
        createdAt: expected.createdAt,
        objectKey: expected.objectKey,
        uploadId: expected.uploadId,
        name: expected.name,
        mimeType: expected.mimeType,
        size: expected.size,
        partSize: expected.partSize,
        startState: expected.startState,
        creationLeaseUntil: expected.creationLeaseUntil,
        creationLeaseToken: expected.creationLeaseToken,
        completionState: expected.completionState,
        completionLeaseUntil: expected.completionLeaseUntil,
        completionLeaseToken: expected.completionLeaseToken,
        completionRevision: expected.completionRevision,
        completionRetryNotBefore: expected.completionRetryNotBefore,
        cleanupLeaseUntil: expected.cleanupLeaseUntil,
        cleanupLeaseToken: expected.cleanupLeaseToken,
      },
    } as never);
    if (deleted.count !== 1) {
      // Roll back the newly-created cleanup as well. It may target a key now
      // owned by a replacement generation only in legacy deterministic rows.
      throw new Error(`Claimed storage upload ${id} changed before settlement`);
    }
    return true;
  };

  return prisma ? await run(prisma) : await startRetryableTransaction(run);
}

// An unknown completion whose object turned up but no longer fits the quota
// (the plan lapsed between the completion and this probe). The object is
// confirmed present and nothing else will publish it, so hand it to the
// delayed object cleanup and drop the row in the same transaction: the
// reservation ends now, the bytes go a little later. The row is matched by
// the probe lease this reconciler holds, so a concurrent operator action on
// the same row makes this a no-op rather than a second cleanup.
export async function abandonBlockedUnknownStorageUploadCompletion({
  id,
  userId,
  objectKey,
  uploadId,
  expectedRevision,
  unknownProbeLeaseToken,
  now,
  objectCleanupNotBefore,
  prisma,
}: {
  id: string;
  userId: string;
  objectKey: string;
  uploadId: string | null;
  expectedRevision: number;
  unknownProbeLeaseToken: string;
  now: Date;
  objectCleanupNotBefore: Date;
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  if (objectCleanupNotBefore.getTime() <= now.getTime()) {
    throw new RangeError("Blocked completion object cleanup must be delayed");
  }
  if (unknownProbeLeaseToken.length === 0) {
    throw new RangeError("Blocked completion cleanup needs the probe lease");
  }
  const run = async (tx: PrismaTransaction): Promise<boolean> => {
    if (
      !(await scheduleDelayedObjectCleanup(tx, {
        objectKey,
        now,
        notBefore: objectCleanupNotBefore,
      }))
    )
      return false;
    const deleted = await tx.storageUpload.deleteMany({
      where: {
        id,
        userId,
        objectKey,
        uploadId,
        completedFileId: null,
        abandonedAt: null,
        completionState: "unknown",
        completionRevision: expectedRevision,
        unknownProbeLeaseToken,
      },
    } as never);
    if (deleted.count !== 1) {
      throw new Error(`Unknown storage completion ${id} changed before cleanup`);
    }
    return true;
  };
  return prisma ? await run(prisma) : await startRetryableTransaction(run);
}

// 完了したアップロードの控えを残す。行ごと消すと、完了応答だけが失われたときに
// 同じ id で結果を取り直せず、やり直しが二重ファイルになる。
//
// 掃除に取られた行には書けない。取られたということは、そのオブジェクトはもう
// 捨てられる——控えを書いてしまうと、File が消えたオブジェクトを指す。書けたか
// どうかを返すので、呼び出し側はその場合に自分が組み上げたオブジェクトを片付け
// られる。
export async function markStorageUploadCompleted({
  id,
  userId,
  fileId,
  expected,
  prisma,
}: {
  id: string;
  userId: string;
  fileId: string;
  expected: StorageUploadGenerationExpectation;
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  const db = prisma ?? (await getDb());
  const result = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      completedFileId: null,
      abandonedAt: null,
      createdAt: expected.createdAt,
      objectKey: expected.objectKey,
      uploadId: expected.uploadId,
      name: expected.name,
      mimeType: expected.mimeType,
      size: expected.size,
      partSize: expected.partSize,
      startState: expected.startState,
      creationLeaseUntil: expected.creationLeaseUntil,
      creationLeaseToken: expected.creationLeaseToken,
      completionState: expected.completionState,
      completionLeaseUntil: expected.completionLeaseUntil,
      completionLeaseToken: expected.completionLeaseToken,
      completionRevision: expected.completionRevision,
      completionRetryNotBefore: expected.completionRetryNotBefore,
      ...(expected.unknownProbeLeaseToken !== undefined
        ? {
            unknownProbeNotBefore: expected.unknownProbeNotBefore,
            unknownProbeLeaseToken: expected.unknownProbeLeaseToken,
          }
        : {}),
      cleanupLeaseUntil: null,
      cleanupLeaseToken: null,
    },
    data: {
      completedFileId: fileId,
      completionState: "settled",
      completionLeaseUntil: null,
      completionLeaseToken: null,
      completionInterventionAt: null,
      completionRetryNotBefore: null,
      unknownProbeNotBefore: null,
      unknownProbeLeaseToken: null,
    },
  } as never);
  return result.count > 0;
}
