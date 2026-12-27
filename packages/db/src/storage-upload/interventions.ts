import { getDb } from "../provider";
import { startRetryableTransaction, type PrismaTransaction } from "../transaction";
import { withCompletionFields } from "./shared";

export async function listStorageUploadInterventions({
  limit = 100,
  prisma,
}: { limit?: number; prisma?: PrismaTransaction } = {}) {
  const db = prisma ?? (await getDb());
  // Fetch all actionable interventions up to the requested limit before filling
  // with unknowns, so unknown rows can never hide operator work.
  const interventionLimit = limit;
  const [interventions, unknowns] = await Promise.all([
    db.storageUpload.findMany({
      where: { completionState: "intervention" },
      orderBy: [{ completionInterventionAt: "asc" }, { createdAt: "asc" }],
      take: interventionLimit,
    } as never),
    db.storageUpload.findMany({
      where: { completionState: "unknown" },
      orderBy: [{ completionInterventionAt: "asc" }, { createdAt: "asc" }],
      take: limit,
    } as never),
  ]);
  return [...interventions, ...unknowns].slice(0, limit);
}

const UNKNOWN_RECOVERY_LEASE_MILLISECONDS = 5 * 60 * 1000;

export async function listUnknownStorageUploadCompletions({
  limit = 100,
  now = new Date(),
  prisma,
}: { limit?: number; now?: Date; prisma?: PrismaTransaction } = {}) {
  const db = prisma ?? (await getDb());
  if (limit <= 0) return [];
  const base = {
    completionState: "unknown",
    reservationKind: "multipart",
    completedFileId: null,
    abandonedAt: null,
  } as const;
  // Never-probed rows have strict priority. At the five-minute scheduler tick,
  // the previous batch becomes due at the same time as this worker runs again;
  // relying on database-specific NULL ordering could let that old batch occupy
  // every slot forever and starve rows beyond the first page.
  const unprobed = await db.storageUpload.findMany({
    where: {
      ...base,
      unknownProbeNotBefore: null,
    },
    orderBy: [{ completionInterventionAt: "asc" }, { createdAt: "asc" }],
    take: limit,
  } as never);
  const remaining = limit - unprobed.length;
  if (remaining === 0) {
    return unprobed.map((row) => withCompletionFields(row)!);
  }
  const due = await db.storageUpload.findMany({
    where: {
      ...base,
      unknownProbeNotBefore: { lte: now },
      // `lte` excludes NULL in SQL, but spell the partition out so correctness
      // does not depend on an ORM or test provider preserving that behavior.
      NOT: { unknownProbeNotBefore: null },
    },
    orderBy: [
      { unknownProbeNotBefore: "asc" },
      { completionInterventionAt: "asc" },
      { createdAt: "asc" },
    ],
    take: remaining,
  } as never);
  return [...unprobed, ...due].map((row) => withCompletionFields(row)!);
}

/** Claim one unknown row for a bounded recovery probe. The retry timestamp is
 * both a durable lease and a fair-scheduling cursor: a crashed worker becomes
 * eligible again, while concurrent workers cannot probe the same row. */
export async function claimUnknownStorageUploadCompletion({
  id,
  userId,
  objectKey,
  uploadId,
  expectedRevision,
  expectedInterventionAt,
  now = new Date(),
  prisma,
}: {
  id: string;
  userId: string;
  objectKey: string;
  uploadId: string | null;
  expectedRevision: number;
  expectedInterventionAt: Date;
  now?: Date;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const leaseUntil = new Date(now.getTime() + UNKNOWN_RECOVERY_LEASE_MILLISECONDS);
  const leaseToken = crypto.randomUUID();
  const updated = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      objectKey,
      uploadId,
      completionState: "unknown",
      completedFileId: null,
      abandonedAt: null,
      completionRevision: expectedRevision,
      completionInterventionAt: expectedInterventionAt,
      OR: [{ unknownProbeNotBefore: null }, { unknownProbeNotBefore: { lte: now } }],
    },
    data: {
      unknownProbeNotBefore: leaseUntil,
      unknownProbeLeaseToken: leaseToken,
      completionRevision: { increment: 1 },
    },
  } as never);
  if (updated.count !== 1) return null;
  return await db.storageUpload
    .findFirst({
      where: {
        id,
        userId,
        completionState: "unknown",
        completionRevision: expectedRevision + 1,
        unknownProbeLeaseToken: leaseToken,
      },
    } as never)
    .then((row) => withCompletionFields(row));
}

/** Promote retry rows whose grace period elapsed into operator intervention. */
export async function escalateDueStorageUploadCompletions({
  now,
  limit = 100,
  prisma,
}: {
  now: Date;
  limit?: number;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const due = await db.storageUpload.findMany({
    where: {
      OR: [
        { completionState: "retry", completionRetryNotBefore: { lte: now } },
        { completionState: "resumed", completionRetryNotBefore: { lte: now } },
        { completionState: "completing", completionLeaseUntil: { lte: now } },
      ],
    },
    orderBy: [{ completionRetryNotBefore: "asc" }, { createdAt: "asc" }],
    take: limit,
  } as never);
  let escalated = 0;
  for (const row of due as unknown as Array<{
    id: string;
    userId: string;
    objectKey: string;
    uploadId: string | null;
    completionState: string;
    completionRetryNotBefore: Date | null;
    completionLeaseToken: string | null;
    completionLeaseUntil: Date | null;
    completionRevision: number;
    completionAttempts: number;
    completionLastError: string | null;
  }>) {
    const completing = row.completionState === "completing";
    const resumed = row.completionState === "resumed";
    const updated = await db.storageUpload.updateMany({
      where: {
        id: row.id,
        userId: row.userId,
        objectKey: row.objectKey,
        uploadId: row.uploadId,
        completionState: row.completionState,
        completionRetryNotBefore: row.completionRetryNotBefore,
        completionLeaseToken: row.completionLeaseToken,
        completionLeaseUntil: row.completionLeaseUntil,
        completionRevision: row.completionRevision,
        completionAttempts: row.completionAttempts,
        completionLastError: row.completionLastError,
        completionInterventionAt: null,
      },
      data: {
        completionState: completing ? "unknown" : "intervention",
        completionInterventionAt: now,
        completionRetryNotBefore: null,
        completionLeaseToken: null,
        completionLeaseUntil: null,
        completionLastError: completing
          ? "Completion lease expired without a recorded outcome"
          : resumed
            ? "Operator resume expired before a provider attempt"
            : row.completionLastError,
        completionAttempts: completing ? row.completionAttempts + 1 : row.completionAttempts,
        completionRevision: { increment: 1 },
      },
    } as never);
    if (updated.count === 1) escalated++;
  }
  return escalated;
}

type StorageUploadInterventionIdentity = {
  id: string;
  userId: string;
  objectKey: string;
  uploadId: string | null;
  expectedRevision: number;
  expectedInterventionAt: Date;
};

export async function resumeStorageUploadIntervention({
  id,
  userId,
  objectKey,
  uploadId,
  expectedRevision,
  expectedInterventionAt,
  now,
  operatorUserId,
  operatorReason,
  operatorEvidence,
  prisma,
}: StorageUploadInterventionIdentity & {
  now: Date;
  operatorUserId: string;
  operatorReason: string;
  operatorEvidence: string;
  prisma?: PrismaTransaction;
}) {
  if (
    !operatorUserId.trim() ||
    operatorReason.trim().length < 10 ||
    operatorEvidence.trim().length < 10
  )
    return {
      status: "unsafe" as const,
      reason: "Operator identity, reason, and evidence are required",
    };
  const db = prisma ?? (await getDb());
  const current = (await db.storageUpload.findFirst({
    where: {
      id,
      userId,
      objectKey,
      uploadId,
      completionState: { in: ["unknown", "intervention"] },
      completionRevision: expectedRevision,
      completionInterventionAt: expectedInterventionAt,
    },
  } as never)) as { completionState?: string } | null;
  if (current?.completionState === "unknown")
    return {
      status: "unsafe" as const,
      reason:
        "Provider completion outcome is unknown; verify the receipt or object before any further action",
    };
  const updated = await db.storageUpload.updateMany({
    where: {
      id,
      userId,
      objectKey,
      uploadId,
      completionState: "intervention",
      completionRevision: expectedRevision,
      completionInterventionAt: expectedInterventionAt,
    },
    data: {
      completionState: "resumed",
      completionInterventionAt: null,
      completionRetryNotBefore: new Date(now.getTime() + 15 * 60_000),
      completionLeaseToken: null,
      completionLeaseUntil: null,
      completionRevision: { increment: 1 },
    },
  } as never);
  return updated.count === 1
    ? { status: "resumed" as const, revision: expectedRevision + 1 }
    : { status: "conflict" as const };
}

export async function terminalizeStorageUploadIntervention({
  id,
  userId,
  objectKey,
  uploadId,
  expectedRevision,
  expectedInterventionAt,
  now,
  operatorUserId,
  operatorReason,
  operatorEvidence,
  prisma,
}: StorageUploadInterventionIdentity & {
  now: Date;
  operatorUserId: string;
  operatorReason: string;
  operatorEvidence: string;
  prisma?: PrismaTransaction;
}) {
  if (
    !operatorUserId.trim() ||
    operatorReason.trim().length < 10 ||
    operatorEvidence.trim().length < 10
  )
    return {
      status: "unsafe" as const,
      reason: "Operator identity, reason, and evidence are required",
    };
  const run = async (tx: PrismaTransaction) => {
    const row = await tx.storageUpload.findFirst({
      where: {
        id,
        userId,
        objectKey,
        uploadId,
        completionState: "intervention",
        completionRevision: expectedRevision,
        completionInterventionAt: expectedInterventionAt,
      },
    } as never);
    if (!row) return { status: "conflict" as const };
    if (row.uploadId) {
      const delayedUntil = new Date(now.getTime() + 15 * 60_000);
      const existingMultipart = await tx.storageMultipartCleanup.findFirst({
        where: { objectKey: row.objectKey, uploadId: row.uploadId },
      } as never);
      if (existingMultipart?.leaseToken && existingMultipart.notBefore.getTime() > now.getTime())
        throw new Error("Multipart cleanup is currently leased");
      if (existingMultipart?.status === "terminal") {
        // An operator-terminalized handle is already settled; never resurrect
        // its multipart outbox. The object cleanup below still gets a grace
        // period so a late provider commit can be collected safely.
      } else if (existingMultipart?.status === "intervention") {
        throw new Error("Multipart cleanup requires operator intervention");
      } else if (existingMultipart) {
        const adjusted = await tx.storageMultipartCleanup.updateMany({
          where: {
            objectKey: row.objectKey,
            uploadId: row.uploadId,
            revision: existingMultipart.revision,
            leaseToken: existingMultipart.leaseToken,
            notBefore: existingMultipart.notBefore,
            status: existingMultipart.status,
          },
          data: {
            leaseToken: null,
            status: "pending",
            notBefore:
              existingMultipart.notBefore.getTime() > delayedUntil.getTime()
                ? existingMultipart.notBefore
                : delayedUntil,
            revision: { increment: 1 },
          },
        } as never);
        if (adjusted.count !== 1)
          throw new Error("Multipart cleanup changed during terminalization");
      } else {
        const createdMultipart = await tx.storageMultipartCleanup.createMany({
          data: [
            {
              objectKey: row.objectKey,
              uploadId: row.uploadId,
              leaseToken: null,
              notBefore: delayedUntil,
              attempts: 0,
              lastError: null,
              interventionAt: null,
              status: "pending",
              revision: 0,
            },
          ],
          skipDuplicates: true,
        } as never);
        const persistedMultipart = await tx.storageMultipartCleanup.findFirst({
          where: { objectKey: row.objectKey, uploadId: row.uploadId },
        } as never);
        if (!persistedMultipart) throw new Error("Multipart cleanup was not durably persisted");
        if (
          createdMultipart.count === 0 &&
          persistedMultipart.status !== "terminal" &&
          (persistedMultipart.leaseToken !== null ||
            !["pending", "retry"].includes(persistedMultipart.status) ||
            persistedMultipart.notBefore.getTime() < delayedUntil.getTime())
        )
          throw new Error("Multipart cleanup changed during terminalization");
      }
      const existing = await tx.storageObjectCleanup.findFirst({
        where: { objectKey: row.objectKey },
        select: { leaseToken: true, notBefore: true },
      });
      if (existing) {
        if (existing.leaseToken && existing.notBefore.getTime() > now.getTime()) {
          throw new Error("Object cleanup is currently leased");
        }
        const adjustedObject = await tx.storageObjectCleanup.updateMany({
          where: {
            objectKey: row.objectKey,
            leaseToken: existing.leaseToken,
            notBefore: existing.notBefore,
          },
          data: {
            leaseToken: null,
            state: "cleanup",
            notBefore:
              existing.notBefore.getTime() > delayedUntil.getTime()
                ? existing.notBefore
                : delayedUntil,
          },
        });
        if (adjustedObject.count !== 1)
          throw new Error("Object cleanup changed during terminalization");
      } else {
        const createdObject = await tx.storageObjectCleanup.createMany({
          data: [
            {
              objectKey: row.objectKey,
              leaseToken: null,
              state: "cleanup",
              notBefore: delayedUntil,
            },
          ],
          skipDuplicates: true,
        });
        const persisted = await tx.storageObjectCleanup.findFirst({
          where: { objectKey: row.objectKey },
        });
        if (
          !persisted ||
          persisted.notBefore.getTime() < delayedUntil.getTime() ||
          (createdObject.count === 0 &&
            (persisted.leaseToken !== null || persisted.state !== "cleanup"))
        )
          throw new Error("Object cleanup changed during terminalization");
      }
      const persistedObjectCleanup = await tx.storageObjectCleanup.findFirst({
        where: { objectKey: row.objectKey },
      });
      if (
        !persistedObjectCleanup ||
        persistedObjectCleanup.notBefore.getTime() < delayedUntil.getTime()
      )
        throw new Error("Object cleanup was not durably persisted");
    } else {
      const delayedUntil = new Date(now.getTime() + 15 * 60_000);
      const createdObject = await tx.storageObjectCleanup.createMany({
        data: [
          {
            objectKey: row.objectKey,
            leaseToken: null,
            state: "cleanup",
            notBefore: delayedUntil,
          },
        ],
        skipDuplicates: true,
      });
      const persisted = await tx.storageObjectCleanup.findFirst({
        where: { objectKey: row.objectKey },
      });
      if (
        !persisted ||
        persisted.notBefore.getTime() < delayedUntil.getTime() ||
        (createdObject.count === 0 &&
          (persisted.leaseToken !== null || persisted.state !== "cleanup"))
      )
        throw new Error("Object cleanup changed during terminalization");
    }
    const removed = await tx.storageUpload.deleteMany({
      where: {
        id,
        userId,
        objectKey,
        uploadId,
        completionState: "intervention",
        completionRevision: expectedRevision,
        completionInterventionAt: expectedInterventionAt,
      },
    } as never);
    if (removed.count !== 1) throw new Error("Storage upload changed during terminalization");
    return { status: "terminalized" as const, revision: expectedRevision + 1 };
  };
  return prisma ? run(prisma) : startRetryableTransaction(run);
}
