import { MAX_GIT_LFS_PART_BYTES } from "@beutl/core";
import type { GitObjectBucket } from "./git-object-store";
import type { GitStorageAccounting } from "./accounting";
import { readBodyAtMost } from "./git-http";
import type { Sha256State } from "./resumable-sha256";
import { sha256Base64 } from "./s3-object-store";
import type { GitScope } from "./tokens";

/** B2 multipart uploads have at most 10,000 parts, and each tus PATCH stores one. */
export const MAX_LFS_PARTS = 10_000;
export const MAX_LFS_OBJECT_BYTES = MAX_LFS_PARTS * MAX_GIT_LFS_PART_BYTES;
// Bounds the LFS records stored per repository and visited by its sweeps.
const MAX_LFS_OBJECTS = 10_000;
/** B2 accepts one PUT of at most 5 GB; larger objects need the desktop's beutl-tus agent. */
export const MAX_BASIC_LFS_OBJECT_BYTES = 5_000_000_000;
export const MIN_TUS_PART_BYTES = 5 * 1024 ** 2;
export const UPLOAD_LIFETIME_MS = 24 * 60 * 60 * 1000;
// Git LFS asks for a new batch when an action expires before its transfer starts.
const UPLOAD_URL_LIFETIME_MS = 60 * 60_000;
/** A PUT that began before its URL expired can still be running after it. */
const LATE_PUT_MS = 60 * 60_000;
/** An upload batch rewrites `touchedAt` only when it is at least this old. */
export const LFS_TOUCH_PRECISION_MS = 60 * 60_000;
export interface GitDurableStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string | string[]): Promise<unknown>;
  list<T>(options: {
    prefix: string;
    startAfter?: string;
    limit?: number;
  }): Promise<Map<string, T>>;
  getAlarm(): Promise<number | null>;
  setAlarm(time: number): Promise<void>;
}
export interface LfsRecord {
  size: number;
  expiresAt: number;
  verified: boolean;
  resourceId: string;
  uploadId?: string;
  versionId?: string;
  offset: number;
  partCount: number;
  /** SHA-256 of the first `offset` bytes, and the digest once every byte arrived. */
  hash?: Sha256State;
  digest?: string;
  /** When the object was last uploaded or offered to an upload batch; collection waits a grace period from it. */
  touchedAt?: number;
  lease?: { id: string; until: number; offset: number; length: number };
  /** Parts are numbered by offset and may arrive out of order; see LfsPart. */
  parallel?: boolean;
  /** B2 accepts a PUT of the object until its last presigned URL expires. */
  uploadUrlUntil?: number;
  /** The upload was wrong; the record only holds the reservation until no URL can fill it. */
  discarded?: boolean;
}
/**
 * A stored B2 part. In a parallel upload it also keeps the SHA-256 state its
 * client said the part starts from and the state the part's bytes led to; the
 * accepted offset passes a part only when its start continues the bytes before.
 */
export type LfsPart = {
  /** Absent while the part's only upload is still in flight. */
  etag?: string;
  partNumber: number;
  length?: number;
  start?: Sha256State;
  end?: Sha256State;
  digest?: string;
  lease?: { id: string; until: number; start?: Sha256State };
};
export const lfsKey = (repoId: string, oid: string) =>
  `git-lfs/repos/${repoId}/${oid.slice(0, 2)}/${oid}`;
export const partPrefix = (oid: string) => `part:${oid}:`;
export const partKey = (oid: string, n: number) =>
  `${partPrefix(oid)}${String(n).padStart(5, "0")}`;
export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
export async function scheduleGitMaintenance(
  storage: GitDurableStorage,
  time: number,
): Promise<void> {
  const alarm = await storage.getAlarm();
  if (alarm === null || time < alarm) await storage.setAlarm(time);
}
export async function readJson(request: Request): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await readBodyAtMost(request, 32 * 1024)));
}

async function readLfsCount(storage: GitDurableStorage, newObjects: number): Promise<number> {
  const count = await storage.get<number>("lfsCount");
  if (count !== undefined && count + newObjects <= MAX_LFS_OBJECTS) return count;
  // Initialize older repositories and confirm the count before rejecting new objects.
  const actual = (await storage.list({ prefix: "lfs:" })).size;
  await storage.put("lfsCount", actual);
  return actual;
}

export async function cleanupLfs(
  storage: GitDurableStorage,
  bucket: GitObjectBucket,
  accounting: GitStorageAccounting | undefined,
  repoId: string,
  oid: string,
  record?: LfsRecord,
  withCountLock?: <T>(work: () => Promise<T>) => Promise<T>,
): Promise<void> {
  const recordKey = `lfs:${oid}`;
  record ??= await storage.get<LfsRecord>(recordKey);
  if (record?.verified) return;
  const key = lfsKey(repoId, oid);
  if (record?.uploadId) await bucket.resumeMultipartUpload(key, record.uploadId).abort();
  // Also covers a successful CreateMultipartUpload whose response was lost.
  await bucket.cleanupMultipartUploads?.(key, [], Infinity);
  await bucket.delete(key);
  await accounting?.releaseLfs(repoId, oid);
  const parts = await storage.list({ prefix: partPrefix(oid) });
  if (parts.size) await storage.delete([...parts.keys()]);
  const updateCount = async () => {
    const [existing, count] = await Promise.all([
      storage.get<LfsRecord>(recordKey),
      storage.get<number>("lfsCount"),
    ]);
    await Promise.all([
      existing ? storage.delete(recordKey) : undefined,
      existing && count !== undefined ? storage.put("lfsCount", Math.max(0, count - 1)) : undefined,
    ]);
  };
  await (withCountLock ? withCountLock(updateCount) : updateCount());
}

/**
 * Ends an upload whose bytes were wrong. While a presigned URL is valid, the object can still be
 * stored, so the record and its reservation stay until then; the sweep that ends expired uploads
 * deletes what arrived and releases them.
 */
export async function discardLfs(
  storage: GitDurableStorage,
  bucket: GitObjectBucket,
  accounting: GitStorageAccounting | undefined,
  repoId: string,
  oid: string,
  record: LfsRecord,
  withCountLock?: <T>(work: () => Promise<T>) => Promise<T>,
): Promise<void> {
  const expiresAt = (record.uploadUrlUntil ?? 0) + LATE_PUT_MS;
  if (record.verified || expiresAt <= Date.now())
    return cleanupLfs(storage, bucket, accounting, repoId, oid, record, withCountLock);
  await storage.put<LfsRecord>(`lfs:${oid}`, {
    size: record.size,
    expiresAt,
    verified: false,
    // No receipt of the discarded upload may continue it.
    resourceId: crypto.randomUUID(),
    offset: 0,
    partCount: 0,
    uploadUrlUntil: record.uploadUrlUntil,
    discarded: true,
  });
  await scheduleGitMaintenance(storage, expiresAt + 1000);
  await accounting?.extendLfs(repoId, oid, expiresAt);
  const key = lfsKey(repoId, oid);
  if (record.uploadId) await bucket.resumeMultipartUpload(key, record.uploadId).abort();
  await bucket.cleanupMultipartUploads?.(key, [], Infinity);
  await bucket.delete(key);
  const parts = await storage.list({ prefix: partPrefix(oid) });
  if (parts.size) await storage.delete([...parts.keys()]);
}

export async function handleLfsBatch(
  request: Request,
  bucket: GitObjectBucket | (() => Promise<GitObjectBucket>),
  storage: GitDurableStorage,
  repoId: string,
  scope: GitScope,
  accounting?: GitStorageAccounting,
  options?: {
    waitForOids?: (oids: string[]) => Promise<void>;
    runForOid?: <T>(oid: string, work: () => Promise<T>) => Promise<T>;
    withCountLock?: <T>(work: () => Promise<T>) => Promise<T>;
  },
): Promise<Response> {
  let resolvedBucket: GitObjectBucket | undefined;
  const getBucket = async () =>
    (resolvedBucket ??= typeof bucket === "function" ? await bucket() : bucket);
  let raw: unknown;
  try {
    raw = await readJson(request);
  } catch {
    // Malformed batch JSON is the client's protocol error.
    return json({ message: "Invalid LFS batch" }, 400);
  }
  const input =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const operation = input?.operation;
  const transfers = input?.transfers;
  const rawObjects = input?.objects;
  if (
    !input ||
    (operation !== "upload" && operation !== "download") ||
    (transfers !== undefined && !Array.isArray(transfers)) ||
    !Array.isArray(rawObjects) ||
    rawObjects.length > 100 ||
    rawObjects.some(
      (o: unknown) =>
        !o ||
        typeof o !== "object" ||
        typeof (o as Record<string, unknown>).oid !== "string" ||
        !/^[0-9a-f]{64}$/u.test((o as Record<string, unknown>).oid as string) ||
        typeof (o as Record<string, unknown>).size !== "number" ||
        !Number.isSafeInteger((o as Record<string, unknown>).size) ||
        ((o as Record<string, unknown>).size as number) < 0,
    )
  )
    return json({ message: "Invalid LFS batch" }, 400);
  if (operation === "upload" && scope !== "write") return json({ message: "Forbidden" }, 403);
  // The desktop's agent resumes uploads of any size; stock Git LFS PUTs each object to B2.
  const transfer = transfers?.includes("beutl-tus") ? "beutl-tus" : "basic";
  if (transfers && !transfers.includes(transfer))
    return json({ message: "LFS needs the basic or beutl-tus transfer" }, 422);
  const ownerId = request.headers.get("x-beutl-git-owner-id") ?? "";
  const credential = { Authorization: request.headers.get("authorization") };
  const base = `${new URL(request.url).origin}/api/v3/git/${repoId}.git/info/lfs/objects`;
  const requested = rawObjects as { oid: string; size: number }[];
  const oids = [...new Set(requested.map(({ oid }) => oid))];
  await options?.waitForOids?.(oids);
  const records = new Map(
    await Promise.all(
      oids.map(async (oid) => [oid, await storage.get<LfsRecord>(`lfs:${oid}`)] as const),
    ),
  );
  const expired = [...records].filter(
    ([, record]) => record && !record.verified && record.expiresAt <= Date.now(),
  );
  if (expired.length) {
    const resolved = await getBucket();
    // Wait for every started cleanup before propagating an error so no sibling
    // cleanup outlives this repository queue slot.
    const settled = await Promise.allSettled(
      expired.map(async ([oid]) => {
        const runCleanup = async () => {
          const current = await storage.get<LfsRecord>(`lfs:${oid}`);
          if (!current) {
            records.delete(oid);
            return;
          }
          if (current.verified || current.expiresAt > Date.now()) {
            records.set(oid, current);
            return;
          }
          await cleanupLfs(
            storage,
            resolved,
            accounting,
            repoId,
            oid,
            current,
            options?.withCountLock,
          );
          records.delete(oid);
        };
        await (options?.runForOid ? options.runForOid(oid, runCleanup) : runCleanup());
      }),
    );
    const failed = settled.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failed) throw failed.reason;
  }

  const now = Date.now();
  const expiresAt = now + UPLOAD_LIFETIME_MS;
  const writes = new Map<string, LfsRecord>();
  const toReserve = new Map<string, { oid: string; size: number; expiresAt: number }>();
  const ready = requested.map(({ oid, size }) => {
    const record = records.get(oid);
    const reservation = record ?? toReserve.get(oid);
    if (reservation && reservation.size !== size)
      return { oid, size, error: { code: 409, message: "LFS size differs from its reservation" } };
    if (input.operation === "download")
      return record?.verified && record.versionId
        ? {
            oid,
            size,
            authenticated: true,
            actions: {
              download: {
                href: `${base}/${oid}/download`,
                header: credential,
              },
            },
          }
        : { oid, size, error: { code: 404, message: "LFS object is not verified" } };
    if (record?.verified) {
      // The client may be about to push a commit that points here.
      if (now - (record.touchedAt ?? 0) > LFS_TOUCH_PRECISION_MS)
        writes.set(oid, { ...record, touchedAt: now });
      return { oid, size };
    }
    if (record?.discarded)
      return {
        oid,
        size,
        error: { code: 409, message: "The last upload was wrong. Try again in a few hours." },
      };
    // Objects already stored need no transfer, whatever their size.
    if (size > (transfer === "basic" ? MAX_BASIC_LFS_OBJECT_BYTES : MAX_LFS_OBJECT_BYTES))
      return {
        oid,
        size,
        error: {
          code: 422,
          message:
            size > MAX_LFS_OBJECT_BYTES
              ? `LFS objects are limited to ${MAX_LFS_OBJECT_BYTES / 1024 ** 3} GiB`
              : "LFS objects over 5 GB need the Beutl desktop app",
        },
      };
    if (!reservation) toReserve.set(oid, { oid, size, expiresAt });
  });

  const overQuota = new Set<string>();
  const reserveAndPersist = async () => {
    let count = 0,
      created = 0;
    if (toReserve.size) {
      count = await readLfsCount(storage, toReserve.size);
      const remainingSlots = Math.max(0, MAX_LFS_OBJECTS - count);
      if (remainingSlots > 0) {
        const candidates = [...toReserve.values()];
        const reservations = accounting?.reserveLfsBatch
          ? await accounting.reserveLfsBatch({
              repoId,
              ownerId,
              items: candidates,
              maxReservations: remainingSlots,
            })
          : undefined;
        for (const item of candidates) {
          if (created >= remainingSlots) break;
          const result = reservations
            ? reservations.get(item.oid)
            : await accounting?.reserveLfs({ repoId, ownerId, ...item });
          if (result === "overQuota") {
            overQuota.add(item.oid);
            continue;
          }
          if (result === "limitReached") continue;
          const record = {
            size: item.size,
            expiresAt,
            verified: false,
            resourceId: crypto.randomUUID(),
            offset: 0,
            partCount: 0,
          };
          writes.set(item.oid, record);
          records.set(item.oid, record);
          created++;
        }
      }
    }
    // Coalesce new records and their counter update into the same storage write batch.
    await Promise.all([
      ...[...writes].map(([oid, record]) => storage.put(`lfs:${oid}`, record)),
      created ? storage.put("lfsCount", count + created) : undefined,
    ]);
    if (created) await scheduleGitMaintenance(storage, expiresAt + 1000);
  };
  await (toReserve.size && options?.withCountLock
    ? options.withCountLock(reserveAndPersist)
    : reserveAndPersist());

  const needsPresign =
    transfer === "basic" && requested.some(({ oid }, index) => !ready[index] && records.has(oid));
  const presignBucket = needsPresign ? await getBucket() : undefined;
  if (needsPresign && !presignBucket?.presignUpload)
    throw new Error("Object storage cannot presign LFS uploads");
  const uploadUrls = new Map<string, { href: string; expires_at: string }>();
  if (needsPresign) {
    // Sign inside the queue of each object, from the record as it is now: B2 accepts the PUT
    // whatever happens to the reservation, so the record must exist and hold the expiry of every
    // URL that leaves this Worker.
    const sign = async (oid: string) => {
      const current = await storage.get<LfsRecord>(`lfs:${oid}`);
      if (!current || current.verified || current.discarded || current.expiresAt <= Date.now())
        return;
      const lifetime = Math.max(
        1000,
        Math.min(UPLOAD_URL_LIFETIME_MS, current.expiresAt - Date.now()),
      );
      const until = Date.now() + lifetime;
      await storage.put<LfsRecord>(`lfs:${oid}`, {
        ...current,
        uploadUrlUntil: Math.max(current.uploadUrlUntil ?? 0, until),
      });
      uploadUrls.set(oid, {
        href: await presignBucket!.presignUpload!(
          lfsKey(repoId, oid),
          current.size,
          oid,
          Math.floor(lifetime / 1000),
        ),
        expires_at: new Date(until).toISOString(),
      });
    };
    const oids = new Set(
      requested.flatMap(({ oid }, index) => (!ready[index] && records.has(oid) ? [oid] : [])),
    );
    await Promise.all(
      [...oids].map((oid) =>
        options?.runForOid ? options.runForOid(oid, () => sign(oid)) : sign(oid),
      ),
    );
  }

  const objects = requested.map(({ oid, size }, index) => {
    if (ready[index]) return ready[index];
    const record = records.get(oid);
    if (!record)
      return {
        oid,
        size,
        error: {
          code: 413,
          message: overQuota.has(oid)
            ? "Account storage quota exceeded"
            : "Repositories are limited to 10,000 LFS objects",
        },
      };
    // The client's own repository credential authorizes tus and verification requests.
    const reservedUntil = new Date(record.expiresAt).toISOString();
    const verify = {
      href: `${base}/${oid}/verify`,
      header: credential,
      expires_at: reservedUntil,
    };
    if (transfer === "beutl-tus")
      return {
        oid,
        size,
        authenticated: true,
        actions: {
          upload: { href: `${base}/${oid}/tus`, header: credential, expires_at: reservedUntil },
          verify,
        },
      };
    const uploadUrl = uploadUrls.get(oid);
    if (!uploadUrl)
      return {
        oid,
        size,
        error: { code: 409, message: "The upload ended during this request. Try again." },
      };
    return {
      oid,
      size,
      authenticated: true,
      actions: {
        // B2 stores the PUT body only if its length and SHA-256 match this object.
        upload: { ...uploadUrl, header: { "x-amz-checksum-sha256": sha256Base64(oid) } },
        verify,
      },
    };
  });
  return new Response(JSON.stringify({ transfer, objects }), {
    headers: { "Content-Type": "application/vnd.git-lfs+json", "Cache-Control": "no-store" },
  });
}
