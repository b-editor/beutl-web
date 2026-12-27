import { sumGitReservedBytes } from "../git-storage";
import { getDb } from "../provider";
import { startRetryableTransaction, type PrismaTransaction } from "../transaction";
import {
  DEDICATED_STORAGE_LATE_PUT_GRACE_MILLISECONDS,
  withCompletionFields,
  type StorageUploadAbandonExpectation,
} from "./shared";

export async function claimStorageUploadForAbandon({
  id,
  userId,
  now,
  expected,
  cleanupLeaseToken,
  cleanupLeaseUntil,
  completionOwnerToken,
  requireExpiredCreationLease = false,
  prisma,
}: {
  id: string;
  userId: string;
  now: Date;
  expected: StorageUploadAbandonExpectation;
  cleanupLeaseToken: string;
  cleanupLeaseUntil: Date;
  completionOwnerToken?: string;
  requireExpiredCreationLease?: boolean;
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  if (cleanupLeaseToken.length === 0 || cleanupLeaseUntil.getTime() <= now.getTime()) {
    throw new RangeError("Storage cleanup lease must expire in the future");
  }
  if (
    completionOwnerToken !== undefined &&
    (completionOwnerToken.length === 0 ||
      expected.completionState !== "completing" ||
      expected.completionLeaseToken !== completionOwnerToken)
  ) {
    throw new RangeError("Storage completion owner handoff is invalid");
  }
  // A stale sweep or account deletion can never take over an in-flight
  // completion merely because its lease elapsed. Only the completion owner
  // that observed a provider outcome may hand its fence to cleanup.
  if (expected.reservationKind === "dedicated") return false;
  if (
    completionOwnerToken === undefined &&
    ["completing", "retry", "resumed", "intervention", "unknown"].includes(expected.completionState)
  ) {
    return false;
  }
  const db = prisma ?? (await getDb());
  const result = await db.storageUpload.updateMany({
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
      ...(expected.lastActivityAt === undefined ? {} : { lastActivityAt: expected.lastActivityAt }),
      AND: [
        {
          OR: [
            { cleanupLeaseToken: null, cleanupLeaseUntil: null },
            { cleanupLeaseUntil: { lte: now } },
          ],
        },
        ...(completionOwnerToken === undefined ? [{ completionState: { not: "completing" } }] : []),
        ...(requireExpiredCreationLease
          ? [
              {
                OR: [{ creationLeaseUntil: null }, { creationLeaseUntil: { lte: now } }],
              },
            ]
          : []),
      ],
    },
    data: {
      abandonedAt: expected.abandonedAt ?? now,
      cleanupLeaseToken,
      cleanupLeaseUntil,
      ...(completionOwnerToken === undefined
        ? {}
        : {
            completionState: "idle",
            completionLeaseUntil: null,
            completionLeaseToken: null,
            completionRetryNotBefore: null,
          }),
    },
  } as never);
  return result.count > 0;
}

/** Freeze an upload for an account cascade without claiming remote cleanup. */
export async function freezeStorageUploadForAccountDeletion({
  id,
  userId,
  now,
  expected,
  prisma,
}: {
  id: string;
  userId: string;
  now: Date;
  expected: StorageUploadAbandonExpectation & { abandonedAt: null };
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  if (expected.reservationKind === "dedicated") {
    if (
      expected.creationLeaseUntil !== null &&
      expected.creationLeaseUntil.getTime() > now.getTime()
    )
      return false;
  } else if (
    ["completing", "retry", "resumed", "intervention", "unknown"].includes(expected.completionState)
  ) {
    return false;
  }
  const run = async (tx: PrismaTransaction) => {
    const frozen = await tx.storageUpload.updateMany({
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
        ...(expected.reservationKind === undefined
          ? {}
          : { reservationKind: expected.reservationKind }),
        cleanupLeaseUntil: null,
        cleanupLeaseToken: null,
        ...(expected.reservationKind === "dedicated"
          ? {}
          : { NOT: { completionState: "completing" } }),
      },
      data: {
        abandonedAt: now,
        ...(expected.reservationKind === "dedicated"
          ? {
              completionState: "idle",
              completionInterventionAt: null,
              creationLeaseUntil: null,
              creationLeaseToken: null,
              completionLeaseUntil: null,
              completionLeaseToken: null,
            }
          : {}),
      },
    } as never);
    if (frozen.count !== 1) return false;
    if (expected.reservationKind === "dedicated") {
      const delayedUntil = new Date(now.getTime() + DEDICATED_STORAGE_LATE_PUT_GRACE_MILLISECONDS);
      const existing = await tx.storageObjectCleanup.findFirst({
        where: { objectKey: expected.objectKey },
        select: { leaseToken: true, notBefore: true },
      } as never);
      if (existing?.leaseToken) {
        throw new Error("Dedicated storage cleanup is currently leased");
      }
      if (existing) {
        const adjusted = await tx.storageObjectCleanup.updateMany({
          where: {
            objectKey: expected.objectKey,
            leaseToken: null,
            notBefore: existing.notBefore,
          },
          data: {
            state: "cleanup",
            notBefore:
              existing.notBefore.getTime() > delayedUntil.getTime()
                ? existing.notBefore
                : delayedUntil,
          },
        } as never);
        if (adjusted.count !== 1) {
          throw new Error("Dedicated storage cleanup changed during freeze");
        }
      } else {
        await tx.storageObjectCleanup.create({
          data: {
            objectKey: expected.objectKey,
            leaseToken: null,
            state: "cleanup",
            notBefore: delayedUntil,
          },
        } as never);
      }
    }
    return true;
  };
  return prisma ? run(prisma) : startRetryableTransaction(run);
}

// 取り消しの墓標の数。まだ現れていない名前の取り消しを書き留めたもので、
// 抱えているものは無い——だからこそ、いくらでも置けてしまってはいけない。
export async function countStorageUploadTombstonesByUserId({
  userId,
  prisma,
}: {
  userId: string;
  prisma?: PrismaTransaction;
}): Promise<number> {
  const db = prisma ?? (await getDb());
  return await db.storageUpload.count({
    where: { userId, uploadId: "", abandonedAt: { not: null } },
  });
}

// まだ終わっていないアップロードの本数。完了済みの控えは数えない——パートは
// もう無く、抱えているものが無いので。
export async function countStorageUploadsByUserId({
  userId,
  prisma,
}: {
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  // 掃除に取られた行は数えない。ここで限っているのは「同時に走らせてよい本数」
  // で、取られた行はもう利用者のものではない——中止に失敗しているあいだ、その分
  // の容量は下の合計に出る。ここで数えると、片付けに失敗しているあいだ新しい
  // アップロードを始められなくなる。
  return await db.storageUpload.count({
    where: { userId, completedFileId: null, abandonedAt: null },
  });
}

// What a browser started and never finished, plus anything already claimed for
// clearing.
//
// A claimed row is one somebody already decided to destroy and could not — the
// bucket would not let go of the parts. Making it wait out the same day as an
// upload nobody has touched leaves that storage paid for, and the account's
// quota spent, for no reason: it is due now.
// The stale rows a sweep wants: uploads that have been idle since `before`
// (no part since then, or never a part and started before then) and rows
// already handed to cleanup. Idleness rather than age, so an upload that is
// still receiving parts is never abandoned however large it is.
export async function listStorageUploadsStartedBefore({
  before,
  now,
  limit,
  prisma,
}: {
  before: Date;
  now: Date;
  limit: number;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const rows = await db.storageUpload.findMany({
    where: {
      AND: [
        {
          OR: [
            {
              completedFileId: null,
              OR: [
                { lastActivityAt: { lt: before } },
                { lastActivityAt: null, createdAt: { lt: before } },
              ],
            },
            { abandonedAt: { not: null } },
          ],
        },
        {
          OR: [{ cleanupLeaseUntil: null }, { cleanupLeaseUntil: { lte: now } }],
        },
        {
          OR: [{ creationLeaseUntil: null }, { creationLeaseUntil: { lte: now } }],
        },
        { completionState: { not: "completing" } },
        { completionState: { not: "retry" } },
        { completionState: { not: "resumed" } },
        { completionState: { not: "intervention" } },
        { completionState: { not: "unknown" } },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
  } as never);
  return rows.map((row) => withCompletionFields(row)!);
}

// How much of the quota the uploads in progress have already spoken for. Two
// uploads started at once would each see only what is already stored, and
// together they could pass the quota; counting what is under way stops that.
export async function sumStorageUploadSizeByUserId({
  userId,
  prisma,
}: {
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const result = await db.storageUpload.aggregate({
    // 完了済みの控えの分は File 側に移っているので、ここで数えると二重になる。
    // 掃除に取られた行は数える——宣言しただけで、中止に失敗しているあいだその
    // パートはバケットに残っている。数えなければ、実際の使用量が枠の外に出る。
    where: { userId, completedFileId: null },
    _sum: { size: true },
  });
  return (result._sum.size ?? BigInt(0)) + (await sumGitReservedBytes(userId, db));
}
