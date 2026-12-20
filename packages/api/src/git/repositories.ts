import {
  GIT_REPOSITORY_LIMIT,
  isGitRepositoryKind,
  type GitRepositoryKind,
  type GitRepositoryStorage,
  type GitRepositorySummary,
} from "@beutl/core";
import {
  createGitRepositoryForOwner,
  getDb,
  sumGitRepositoryStorage,
  type GitRepositoryBytes,
} from "@beutl/db";
import { gitRepositoryObject, type GitEnvironment } from "./environment";

// Repository management shared by the public v3 API and the Web dashboard.
// Every query is scoped to the caller's account; another account's repository
// is indistinguishable from a missing one.

type RepositoryRow = {
  id: string;
  name: string;
  kind?: string;
  createdAt: Date;
  updatedAt: Date;
  thumbnailUpdatedAt?: Date | null;
};

export function gitRepositorySummary(row: RepositoryRow, origin: string): GitRepositorySummary {
  return {
    id: row.id,
    name: row.name,
    kind: isGitRepositoryKind(row.kind) ? row.kind : "project",
    url: `${origin}/api/v3/git/${row.id}.git`,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    thumbnailUpdatedAt: row.thumbnailUpdatedAt ? row.thumbnailUpdatedAt.toISOString() : null,
  };
}

function summary(row: RepositoryRow, origin: string): GitRepositorySummary {
  return gitRepositorySummary(row, origin);
}

const MAX_SAFE_BYTES = BigInt(Number.MAX_SAFE_INTEGER);
// Byte counts stay far below 2^53; the clamp only keeps the JSON a plain number.
const byteCount = (value: bigint) => Number(value > MAX_SAFE_BYTES ? MAX_SAFE_BYTES : value);

function storageOf(bytes: GitRepositoryBytes | undefined): GitRepositoryStorage {
  return {
    historyBytes: byteCount(bytes?.historyBytes ?? BigInt(0)),
    mediaBytes: byteCount(bytes?.mediaBytes ?? BigInt(0)),
  };
}

export async function listGitRepositories(
  ownerId: string,
  origin: string,
): Promise<GitRepositorySummary[]> {
  const db = await getDb();
  const [rows, storage] = await Promise.all([
    db.gitRepository.findMany({
      where: { ownerId, deletedAt: null },
      orderBy: { createdAt: "desc" },
      take: GIT_REPOSITORY_LIMIT,
    }),
    sumGitRepositoryStorage(ownerId),
  ]);
  return rows.map((row) => ({ ...summary(row, origin), storage: storageOf(storage.get(row.id)) }));
}

/**
 * One repository of the owner. With `storage`, it also carries the bytes the
 * repository holds; with `env` as well, the media waiting to be deleted, which
 * only the repository object knows. Failing to read that only omits it.
 */
export async function findGitRepository(
  ownerId: string,
  id: string,
  origin: string,
  options: { storage?: boolean; env?: GitEnvironment } = {},
): Promise<GitRepositorySummary | null> {
  const row = await (
    await getDb()
  ).gitRepository.findFirst({ where: { id, ownerId, deletedAt: null } });
  if (!row || !options.storage) return row && summary(row, origin);
  // Only an owned repository's object is asked, so no other ID gets one bound.
  const [bytes, pending] = await Promise.all([
    sumGitRepositoryStorage(ownerId, [id]),
    options.env ? withinPendingDeletionBudget(pendingDeletion(options.env, id)) : undefined,
  ]);
  const storage = storageOf(bytes.get(id));
  if (pending) storage.pendingDeletion = pending;
  return { ...summary(row, origin), storage };
}

// The repository object serves one request at a time, so a slow push can hold this
// read; the page shows without the note rather than waiting for it.
const PENDING_DELETION_BUDGET_MS = 2_000;

async function withinPendingDeletionBudget(
  read: Promise<GitRepositoryStorage["pendingDeletion"]>,
): Promise<GitRepositoryStorage["pendingDeletion"]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), PENDING_DELETION_BUDGET_MS);
  });
  try {
    return await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function pendingDeletion(
  env: GitEnvironment,
  id: string,
): Promise<GitRepositoryStorage["pendingDeletion"]> {
  try {
    const response = await gitRepositoryObject(env, id).storage();
    if (!response.ok) throw new Error(`Repository object answered ${response.status}`);
    const { lfsPending } = (await response.json()) as {
      lfsPending?: { bytes?: unknown; count?: unknown; nextDeletionAt?: unknown } | null;
    };
    if (!lfsPending) return undefined;
    const { bytes, count, nextDeletionAt } = lfsPending;
    if (
      !Number.isSafeInteger(bytes) ||
      !Number.isSafeInteger(count) ||
      !Number.isSafeInteger(nextDeletionAt) ||
      (count as number) <= 0
    )
      throw new Error("Repository object returned a malformed storage summary");
    return {
      bytes: bytes as number,
      count: count as number,
      deleteAfter: new Date(nextDeletionAt as number).toISOString(),
    };
  } catch (error) {
    // The amounts the account meter counts are already known; this is only a note on them.
    console.error("Git repository storage summary unavailable", { repoId: id, error });
    return undefined;
  }
}

export async function ownsActiveGitRepository(ownerId: string, id: string): Promise<boolean> {
  return !!(await (
    await getDb()
  ).gitRepository.findFirst({
    where: { id, ownerId, deletedAt: null },
    select: { id: true },
  }));
}

/** A retried creationId returns the repository it created instead of a second one. */
export async function createGitRepository(
  ownerId: string,
  name: string,
  creationId: string | undefined,
  origin: string,
  kind: GitRepositoryKind = "project",
): Promise<
  | { status: "created"; repository: GitRepositorySummary }
  | { status: "limitReached" }
  | { status: "conflict" }
> {
  try {
    const result = await createGitRepositoryForOwner(
      ownerId,
      name,
      GIT_REPOSITORY_LIMIT,
      creationId,
      kind,
    );
    return result.status === "created"
      ? { status: "created", repository: summary(result.repository, origin) }
      : result;
  } catch (error) {
    // Concurrent first uses of one creationId race on the primary key.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return { status: "conflict" };
    }
    throw error;
  }
}

export async function renameGitRepository(
  ownerId: string,
  id: string,
  name: string,
  origin: string,
): Promise<GitRepositorySummary | null> {
  return updateGitRepository(ownerId, id, { name }, origin);
}

export async function updateGitRepository(
  ownerId: string,
  id: string,
  changes: { name?: string; kind?: GitRepositoryKind },
  origin: string,
): Promise<GitRepositorySummary | null> {
  const data: { name?: string; kind?: string } = {};
  if (changes.name !== undefined) data.name = changes.name;
  if (changes.kind !== undefined) data.kind = changes.kind;
  try {
    // The owner and deletion filters make the update itself the authorization check.
    const row = await (
      await getDb()
    ).gitRepository.update({ where: { id, ownerId, deletedAt: null }, data });
    return summary(row, origin);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2025")
      return null;
    throw error;
  }
}

/** Soft-deletes first; storage cleanup that fails here is retried by the scheduled reconciler. */
export async function deleteGitRepository(
  env: GitEnvironment,
  ownerId: string,
  id: string,
): Promise<boolean> {
  const { count } = await (
    await getDb()
  ).gitRepository.updateMany({
    where: { id, ownerId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  if (count === 0) return false;
  try {
    await gitRepositoryObject(env, id).cleanup();
  } catch (error) {
    console.error("Git repository cleanup deferred", { repoId: id, error });
  }
  return true;
}
