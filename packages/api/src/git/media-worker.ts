import { createHash } from "node:crypto";
import { MAX_GIT_LFS_PART_BYTES } from "@beutl/core";
import type { GitObjectBucket } from "./git-object-store";
import type { GitAccess, GitMediaAction, GitRepositoryObject } from "./environment";
import { lfsKey, MAX_LFS_OBJECT_BYTES, MIN_TUS_PART_BYTES, readJson, type LfsRecord } from "./lfs";
import { ResumableSha256, type Sha256State } from "./resumable-sha256";
import { sha256Base64 } from "./s3-object-store";

// LFS bodies stream between the client and B2 in the ordinary Worker. The
// repository object only records reservations, offsets, receipts and hash state.

/** Metadata-only target for LFS operations that never stream bodies in the Worker. */
export type LfsMetadataTarget = { repository: GitRepositoryObject; access: GitAccess; oid: string };
/** One LFS object of a repository whose access the route has already verified. */
export type LfsObject = LfsMetadataTarget & { bucket: GitObjectBucket };

const integer = (s: string | null) =>
  s !== null && /^\d+$/u.test(s) && Number.isSafeInteger(Number(s)) ? Number(s) : -1;
/**
 * Parallel tus parts: a PATCH may store any 32 MiB part at or after the
 * accepted offset when it names the SHA-256 state of the bytes before it in
 * Beutl-Sha256-State, as 64 hex digits of the eight chaining words. Responses
 * carry the part size, and HEAD the state at the accepted offset to resume from.
 */
const PARALLEL_HEADERS = { "Beutl-Part-Size": String(MAX_GIT_LFS_PART_BYTES) };
function readHashState(value: string | null): Sha256State | undefined | null {
  if (value === null) return undefined;
  if (!/^[0-9a-f]{64}$/u.test(value)) return null;
  return {
    words: Array.from({ length: 8 }, (_, i) => Number.parseInt(value.slice(i * 8, i * 8 + 8), 16)),
    tail: "",
  };
}
const hashStateHeader = (state: Sha256State | undefined): Record<string, string> =>
  state && state.tail === ""
    ? {
        "Beutl-Sha256-State": state.words
          .map((word) => word.toString(16).padStart(8, "0"))
          .join(""),
      }
    : {};
// The route adds Tus-Resumable to every response on tus paths.
const tus = (status: number, headers: HeadersInit = {}, body?: string) =>
  new Response(body ?? null, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });

function metadata(
  object: LfsMetadataTarget,
  action: "status" | GitMediaAction,
  body?: unknown,
): Promise<Response> {
  return object.repository.media(object.access, object.oid, action, body);
}
async function recordFrom(response: Response): Promise<LfsRecord> {
  if (!response.ok) throw new Error(`Git metadata request returned HTTP ${response.status}`);
  return response.json() as Promise<LfsRecord>;
}

/**
 * Streams one PATCH into B2 while hashing its bytes. Objects that arrive in a
 * single PATCH (<= 32 MiB) use a single checksum-pinned PUT with native SHA-256;
 * multi-part objects continue the resumable SHA-256 into a B2 multipart upload.
 */
async function uploadPart(
  object: LfsObject,
  resourceId: string,
  offset: number,
  length: number,
  body: ReadableStream<Uint8Array>,
  start?: Sha256State,
): Promise<Response> {
  const singlePut = typeof object.bucket.putStream === "function";
  const prepare = await metadata(object, "part", { resourceId, offset, length, start, singlePut });
  if (!prepare.ok) return prepare;
  const lease = (await prepare.json()) as {
    mode?: "single";
    uploadId?: string;
    partNumber?: number;
    leaseId: string;
    hash?: Sha256State;
    size: number;
  };
  const singleRequest = offset === 0 && length === lease.size;
  const nativeHash = singleRequest ? createHash("sha256") : undefined;
  const resumableHash = singleRequest ? undefined : new ResumableSha256(lease.hash, offset);
  let received = 0;
  const bounded = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > length) throw new Error("tus body exceeds Content-Length");
        if (nativeHash) nativeHash.update(chunk);
        else resumableHash!.update(chunk);
        controller.enqueue(chunk);
      },
      flush() {
        if (received !== length) throw new Error("tus body is incomplete");
      },
    }),
  );
  const key = lfsKey(object.access.repoId, object.oid);
  const cancelLease = (payload: Record<string, unknown>) =>
    metadata(object, "cancel", payload).catch(() => {
      // The part failure below is what the client must see. A lost cancel only
      // leaves the lease to expire, after which the client can retry the part.
      return undefined;
    });
  if (lease.mode === "single") {
    let stored: { versionId?: string } | void;
    try {
      stored = await object.bucket.putStream!(key, bounded, length, {
        checksumSha256: sha256Base64(object.oid),
      });
    } catch (error) {
      if (received === length) {
        const digest = nativeHash!.digest("hex");
        if (digest !== object.oid) {
          return await metadata(object, "accept", {
            resourceId,
            leaseId: lease.leaseId,
            singlePut: true,
            digest,
          });
        }
      }
      await cancelLease({ resourceId, leaseId: lease.leaseId, singlePut: true });
      throw error;
    }
    try {
      const versionId =
        stored && typeof stored === "object" && "versionId" in stored
          ? stored.versionId
          : undefined;
      return await metadata(object, "accept", {
        resourceId,
        leaseId: lease.leaseId,
        singlePut: true,
        digest: nativeHash!.digest("hex"),
        ...(versionId ? { versionId } : {}),
      });
    } catch (error) {
      await cancelLease({ resourceId, leaseId: lease.leaseId, singlePut: true });
      throw error;
    }
  }
  try {
    const part = await object.bucket
      .resumeMultipartUpload(key, lease.uploadId!)
      .uploadPart(lease.partNumber!, bounded, length);
    const digest = nativeHash
      ? nativeHash.digest("hex")
      : offset + length === lease.size
        ? resumableHash!.digestHex()
        : undefined;
    return await metadata(object, "accept", {
      resourceId,
      leaseId: lease.leaseId,
      ...part,
      ...(digest !== undefined ? { digest } : { hash: resumableHash!.snapshot() }),
    });
  } catch (error) {
    await cancelLease({ resourceId, leaseId: lease.leaseId, partNumber: lease.partNumber });
    throw error;
  }
}

export function tusOptions(): Response {
  return tus(204, {
    "Tus-Version": "1.0.0",
    "Tus-Extension": "creation,expiration",
    "Tus-Max-Size": String(MAX_LFS_OBJECT_BYTES),
    "Upload-Min-Part-Size": String(MIN_TUS_PART_BYTES),
    "Upload-Max-Part-Size": String(MAX_GIT_LFS_PART_BYTES),
    ...PARALLEL_HEADERS,
  });
}

export async function createTusUpload(
  request: Request,
  object: LfsMetadataTarget,
): Promise<Response> {
  if (request.headers.get("upload-defer-length")) return tus(400, {}, "Upload-Length is required");
  const response = await metadata(object, "create", {
    length: integer(request.headers.get("upload-length")),
  });
  if (!response.ok) return tus(response.status, {}, await response.text());
  const record = await recordFrom(response);
  const url = new URL(request.url);
  return tus(201, {
    Location: `${url.origin}${url.pathname}/${record.resourceId}`,
    ...PARALLEL_HEADERS,
    ...(record.verified ? {} : { "Upload-Expires": new Date(record.expiresAt).toUTCString() }),
  });
}

async function currentUpload(
  object: LfsMetadataTarget,
  resourceId: string,
): Promise<LfsRecord | Response> {
  const status = await metadata(object, "status");
  if (!status.ok) return tus(status.status);
  const record = await recordFrom(status);
  return record.resourceId === resourceId ? record : tus(404);
}

/** HEAD reports the accepted offset and also recovers completion after a lost PATCH response. */
export async function readTusUpload(
  object: LfsMetadataTarget,
  resourceId: string,
): Promise<Response> {
  const record = await currentUpload(object, resourceId);
  return record instanceof Response ? record : finishTusUpload(object, record, 200);
}

export async function appendTusUpload(
  request: Request,
  object: LfsObject,
  resourceId: string,
): Promise<Response> {
  if (request.headers.get("content-type")?.toLowerCase() !== "application/offset+octet-stream")
    return tus(415);
  const offset = integer(request.headers.get("upload-offset"));
  const length = integer(request.headers.get("content-length"));
  const start = readHashState(request.headers.get("beutl-sha256-state"));
  if (start === null) return tus(400, {}, "Invalid Beutl-Sha256-State");
  if (!request.body || offset < 0 || length < 0 || length > MAX_GIT_LFS_PART_BYTES) return tus(400);
  const receipt = await uploadPart(object, resourceId, offset, length, request.body, start);
  if (!receipt.ok) {
    const currentOffset = receipt.headers.get("upload-offset");
    return tus(
      receipt.status,
      currentOffset === null ? {} : { "Upload-Offset": currentOffset },
      await receipt.text(),
    );
  }
  return finishTusUpload(object, await recordFrom(receipt), 204);
}

/** The PATCH that stores the last byte also publishes the object, as tus clients expect. */
async function finishTusUpload(
  object: LfsMetadataTarget,
  record: LfsRecord,
  status: number,
): Promise<Response> {
  if (record.offset === record.size && !record.verified) {
    const completed = await metadata(object, "complete", { resourceId: record.resourceId });
    if (!completed.ok) return tus(completed.status, {}, await completed.text());
    record = await recordFrom(completed);
  }
  return tus(status, {
    "Upload-Offset": String(record.offset),
    "Upload-Length": String(record.size),
    "Upload-Verified": String(record.verified),
    ...PARALLEL_HEADERS,
    ...hashStateHeader(record.hash),
    ...(record.verified ? {} : { "Upload-Expires": new Date(record.expiresAt).toUTCString() }),
  });
}

const lfs = (status: number, message?: string) =>
  new Response(message === undefined ? null : JSON.stringify({ message }), {
    status,
    headers: { "Content-Type": "application/vnd.git-lfs+json", "Cache-Control": "no-store" },
  });

/** The basic transfer's verify action, sent after the client PUT the object to B2. */
export async function verifyLfsUpload(
  request: Request,
  object: LfsMetadataTarget,
): Promise<Response> {
  let raw: unknown;
  try {
    raw = await readJson(request);
  } catch {
    // Malformed JSON is the client's protocol error.
    return lfs(400, "Invalid LFS verify request");
  }
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (
    input?.oid !== object.oid ||
    typeof input.size !== "number" ||
    !Number.isSafeInteger(input.size)
  )
    return lfs(422, "Invalid LFS verify request");
  const verified = await metadata(object, "verify", { size: input.size });
  return verified.ok ? lfs(200) : lfs(verified.status, await verified.text());
}

/** Streams the recorded B2 version for GET and HEAD, with single ranges and If-Range. */
export async function downloadLfsObject(request: Request, object: LfsObject): Promise<Response> {
  const method = request.method === "HEAD" ? "HEAD" : "GET";
  const status = await metadata(object, "status");
  if (!status.ok) return new Response(null, { status: status.status });
  const record = await recordFrom(status);
  if (!record.verified || !record.versionId) return new Response(null, { status: 404 });
  let range = request.headers.get("range") ?? undefined;
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/u.test(range))
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${record.size}` },
    });
  const key = lfsKey(object.access.repoId, object.oid);
  const ifRange = request.headers.get("if-range");
  if (range && ifRange) {
    const head = await object.bucket.download(
      key,
      record.versionId,
      "HEAD",
      undefined,
      request.signal,
    );
    const modified = Date.parse(head.headers.get("last-modified") ?? "");
    if (!head.ok) return new Response(null, { status: head.status });
    if (
      ifRange !== head.headers.get("etag") &&
      !(Number.isFinite(modified) && modified <= Date.parse(ifRange))
    )
      range = undefined;
  }
  const upstream = await object.bucket.download(
    key,
    record.versionId,
    method,
    range,
    request.signal,
  );
  const responseHeaders = new Headers({
    "Cache-Control": "private, no-store",
    "Accept-Ranges": "bytes",
    // The uploader chose the stored type, and this origin also serves the signed-in site:
    // a browser must save these bytes, never run them as a page.
    "Content-Type": "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  for (const name of ["content-length", "content-range", "etag", "last-modified"])
    if (upstream.headers.has(name)) responseHeaders.set(name, upstream.headers.get(name)!);
  if (!upstream.ok) {
    await upstream.body?.cancel().catch(() => {});
    responseHeaders.delete("content-length");
    return new Response(null, {
      status: upstream.status,
      headers: responseHeaders,
    });
  }
  // No buffering or redirect: the ordinary Worker owns the B2 fetch and stream.
  return new Response(method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}
