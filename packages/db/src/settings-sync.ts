import {
  isSettingsSyncTemplateDocumentName,
  SETTINGS_SYNC_DOCUMENT_LIMIT,
  SETTINGS_SYNC_TEMPLATE_DOCUMENT_LIMIT,
  SETTINGS_SYNC_TEMPLATE_DOCUMENT_PREFIX,
} from "@beutl/core";
import { getDb } from "./provider";
import { startRetryableTransaction } from "./transaction";

export type SettingsSyncDocumentSummary = {
  name: string;
  revision: number;
  size: number;
  updatedAt: Date;
  deviceName: string | null;
  clientVersion: string | null;
};

export type SettingsSyncDocumentWithContent = SettingsSyncDocumentSummary & {
  /** Serialized JSON. */
  content: string;
};

export type SettingsSyncWriteResult =
  | { status: "written"; revision: number; updatedAt: Date }
  | { status: "conflict" }
  | { status: "limitReached" };

const SUMMARY_SELECT = {
  name: true,
  revision: true,
  size: true,
  updatedAt: true,
  deviceName: true,
  clientVersion: true,
} as const;

// A random start, so that a revision a client kept from before a delete-all
// matches the recreated document only by chance (about 2^-30). At most 2^30,
// which leaves 2^30 - 1 increments below the Int column's maximum.
function initialRevision(): number {
  return (crypto.getRandomValues(new Uint32Array(1))[0] % 2 ** 30) + 1;
}

export async function listSettingsSyncDocuments(
  userId: string,
): Promise<SettingsSyncDocumentSummary[]> {
  const db = await getDb();
  return await db.settingsSyncDocument.findMany({
    where: { userId },
    select: SUMMARY_SELECT,
    orderBy: { name: "asc" },
  });
}

export async function getSettingsSyncDocument(
  userId: string,
  name: string,
): Promise<SettingsSyncDocumentWithContent | null> {
  const db = await getDb();
  return await db.settingsSyncDocument.findUnique({
    where: { userId_name: { userId, name } },
    select: { ...SUMMARY_SELECT, content: true },
  });
}

/**
 * Compare-and-set: writes only while the stored revision is `baseRevision`.
 * `null` creates a document that must not exist yet, within the per-user
 * limit for its kind. Any other outcome is a conflict for the caller to merge.
 */
export async function putSettingsSyncDocumentWithRevision({
  userId,
  name,
  baseRevision,
  content,
  size,
  deviceName,
  clientVersion,
}: {
  userId: string;
  name: string;
  baseRevision: number | null;
  content: string;
  size: number;
  deviceName: string | null;
  clientVersion: string | null;
}): Promise<SettingsSyncWriteResult> {
  try {
    return await startRetryableTransaction<SettingsSyncWriteResult>(
      async (tx) => {
        const updatedAt = new Date();
        if (baseRevision !== null) {
          const updated = await tx.settingsSyncDocument.updateMany({
            where: { userId, name, revision: baseRevision },
            data: {
              content,
              size,
              deviceName,
              clientVersion,
              updatedAt,
              revision: { increment: 1 },
            },
          });
          return updated.count === 1
            ? { status: "written", revision: baseRevision + 1, updatedAt }
            : { status: "conflict" };
        }
        // An existing name is a conflict even when the account is at its limit.
        const existing = await tx.settingsSyncDocument.findUnique({
          where: { userId_name: { userId, name } },
          select: { revision: true },
        });
        if (existing) return { status: "conflict" };
        // Template documents and the other documents each have a limit of their
        // own. Serializable isolation makes concurrent creations retry instead
        // of both passing this count.
        const templates = { name: { startsWith: SETTINGS_SYNC_TEMPLATE_DOCUMENT_PREFIX } };
        const template = isSettingsSyncTemplateDocumentName(name);
        const count = await tx.settingsSyncDocument.count({
          where: { userId, ...(template ? templates : { NOT: templates }) },
        });
        const limit = template
          ? SETTINGS_SYNC_TEMPLATE_DOCUMENT_LIMIT
          : SETTINGS_SYNC_DOCUMENT_LIMIT;
        if (count >= limit) return { status: "limitReached" };
        const created = await tx.settingsSyncDocument.create({
          data: {
            userId,
            name,
            revision: initialRevision(),
            content,
            size,
            deviceName,
            clientVersion,
            updatedAt,
          },
          select: { revision: true, updatedAt: true },
        });
        return { status: "written", ...created };
      },
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    // A concurrent first write of the same name committed before this one.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return { status: "conflict" };
    }
    throw error;
  }
}

/**
 * Deletes one document whatever its revision. Returns false when the user has
 * no document of that name.
 */
export async function deleteSettingsSyncDocument(userId: string, name: string): Promise<boolean> {
  const db = await getDb();
  const { count } = await db.settingsSyncDocument.deleteMany({
    where: { userId, name },
  });
  return count > 0;
}

export async function deleteAllSettingsSyncDocuments(userId: string): Promise<number> {
  const db = await getDb();
  const { count } = await db.settingsSyncDocument.deleteMany({
    where: { userId },
  });
  return count;
}
