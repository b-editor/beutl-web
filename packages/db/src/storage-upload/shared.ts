import { getDb } from "../provider";
import type { PrismaTransaction } from "../transaction";

export type StorageUploadCompletionFields = {
  completionState: string;
  completionLeaseUntil: Date | null;
  completionLeaseToken: string | null;
  completionAttempts: number;
  completionLastError: string | null;
  completionInterventionAt: Date | null;
  completionRetryNotBefore: Date | null;
  unknownProbeNotBefore: Date | null;
  unknownProbeLeaseToken: string | null;
  completionRevision: number;
  reservationKind: "multipart" | "dedicated";
};

export type StorageUploadGenerationExpectation = {
  createdAt: Date;
  objectKey: string;
  uploadId: string | null;
  name: string;
  mimeType: string;
  size: bigint;
  partSize: number;
  startState: string;
  creationLeaseUntil: Date | null;
  creationLeaseToken: string | null;
  completionState: string;
  completionLeaseUntil: Date | null;
  completionLeaseToken: string | null;
  completionRevision: number;
  completionRetryNotBefore: Date | null;
  unknownProbeNotBefore?: Date | null;
  unknownProbeLeaseToken?: string | null;
  reservationKind?: "multipart" | "dedicated";
};

// 「この行のパートは自分が捨てる」と宣言する。完了済みでも、既に誰かが宣言して
// いても取れない。取れた行にはもう控えを書けないので、そのあとで中止しても
// オブジェクトを消しても、File がそれを指すことはない。
export type StorageUploadAbandonExpectation = StorageUploadGenerationExpectation & {
  abandonedAt: Date | null;
  cleanupLeaseUntil: Date | null;
  cleanupLeaseToken: string | null;
  // The activity the caller saw. A sweep that lists an idle row must not
  // claim it once a part has touched it since; a caller that holds a
  // completion lease does not care and leaves this out.
  lastActivityAt?: Date | null;
};

export const DEDICATED_STORAGE_WRITE_LEASE_MILLISECONDS = 60 * 1000;
export const DEDICATED_STORAGE_LATE_PUT_GRACE_MILLISECONDS = 15 * 60 * 1000;

/**
 * A dedicated storage commit reads the quota, writes the file, publishes the
 * package release and settles the reservation in one transaction. Over
 * Hyperdrive that can take longer than Prisma's 5-second default, and an
 * expired transaction leaves the package unpublished after its upload.
 */
export const DEDICATED_STORAGE_TRANSACTION = {
  maxWait: 5_000,
  timeout: 20_000,
} as const;

export function withCompletionFields<T extends object>(
  value: T | null,
): (T & StorageUploadCompletionFields) | null {
  return value as (T & StorageUploadCompletionFields) | null;
}

export async function insertStorageUpload({
  userId,
  id,
  objectKey,
  reservationKind = "multipart",
  uploadId,
  name,
  mimeType,
  size,
  partSize,
  abandonedAt,
  startState = "active",
  creationLeaseUntil,
  creationLeaseToken,
  completionState = "idle",
  completionLeaseUntil,
  completionLeaseToken,
  completionAttempts = 0,
  completionLastError = null,
  completionInterventionAt = null,
  completionRetryNotBefore = null,
  completionRevision = 0,
  unknownProbeNotBefore = null,
  unknownProbeLeaseToken = null,
  prisma,
}: {
  userId: string;
  id: string;
  objectKey: string;
  reservationKind?: "multipart" | "dedicated";
  uploadId: string | null;
  name: string;
  mimeType: string;
  size: bigint;
  partSize: number;
  // 最初から掃除のものとして置く行。誰も知らないまま残ったマルチパートを、
  // 掃除が見つけられる場所に書き留めるために使う。
  abandonedAt?: Date;
  startState?: "intent" | "creating" | "active" | "dedicated";
  creationLeaseUntil?: Date | null;
  creationLeaseToken?: string | null;
  completionState?:
    | "idle"
    | "retry"
    | "resumed"
    | "completing"
    | "settled"
    | "intervention"
    | "unknown";
  completionLeaseUntil?: Date | null;
  completionLeaseToken?: string | null;
  completionAttempts?: number;
  completionLastError?: string | null;
  completionInterventionAt?: Date | null;
  completionRetryNotBefore?: Date | null;
  completionRevision?: number;
  unknownProbeNotBefore?: Date | null;
  unknownProbeLeaseToken?: string | null;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const created = await db.storageUpload.create({
    data: {
      id,
      userId,
      objectKey,
      reservationKind,
      uploadId,
      name,
      mimeType,
      size,
      partSize,
      ...(abandonedAt ? { abandonedAt } : {}),
      startState,
      creationLeaseUntil: creationLeaseUntil ?? null,
      creationLeaseToken: creationLeaseToken ?? null,
      completionState,
      completionLeaseUntil: completionLeaseUntil ?? null,
      completionLeaseToken: completionLeaseToken ?? null,
      completionAttempts,
      completionLastError,
      completionInterventionAt,
      completionRetryNotBefore,
      completionRevision,
      unknownProbeNotBefore,
      unknownProbeLeaseToken,
    },
  } as never);
  return withCompletionFields(created)!;
}

/** Reserve quota and persist a start intent before contacting the bucket. */
export async function createStorageUploadIntent({
  userId,
  id,
  objectKey,
  name,
  mimeType,
  size,
  partSize,
  prisma,
}: {
  userId: string;
  id: string;
  objectKey: string;
  name: string;
  mimeType: string;
  size: bigint;
  partSize: number;
  prisma?: PrismaTransaction;
}) {
  return insertStorageUpload({
    userId,
    id,
    objectKey,
    uploadId: null,
    name,
    mimeType,
    size,
    partSize,
    startState: "intent",
    creationLeaseUntil: null,
    prisma,
  });
}

// Queue a delayed deletion of an object and make sure nothing else holds it.
// False when a live lease already owns the object's cleanup; the caller then
// leaves its row for a later pass.
export async function scheduleDelayedObjectCleanup(
  tx: PrismaTransaction,
  { objectKey, now, notBefore }: { objectKey: string; now: Date; notBefore: Date },
): Promise<boolean> {
  await tx.storageObjectCleanup.createMany({
    data: [
      {
        objectKey,
        leaseToken: null,
        state: "cleanup",
        notBefore,
      },
    ],
    skipDuplicates: true,
  });
  const cleanup = await tx.storageObjectCleanup.findFirst({
    where: { objectKey },
    select: {
      objectKey: true,
      leaseToken: true,
      notBefore: true,
    },
  });
  if (!cleanup) {
    throw new Error(`Object cleanup ${objectKey} was not persisted`);
  }
  if (cleanup.leaseToken && cleanup.notBefore.getTime() > now.getTime()) {
    return false;
  }

  const delayedUntil =
    cleanup.notBefore.getTime() > notBefore.getTime() ? cleanup.notBefore : notBefore;
  const delayed = await tx.storageObjectCleanup.updateMany({
    where: {
      objectKey,
      leaseToken: cleanup.leaseToken,
      notBefore: cleanup.notBefore,
    },
    data: {
      leaseToken: null,
      state: "cleanup",
      notBefore: delayedUntil,
    },
  });
  if (delayed.count !== 1) {
    throw new Error(`Object cleanup ${objectKey} changed before it was delayed`);
  }
  return true;
}
