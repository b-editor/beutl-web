import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vite-plus/test";
import { runWithDbProvider } from "@beutl/db";
import { api } from "@beutl/api/app";
import type { GitStorageAccounting } from "../packages/api/src/git/accounting";
import { GitRepositoryDurableObject } from "../packages/api/src/git/repo-durable-object";
import { gitRepositoryObject } from "../packages/api/src/git/environment";
import {
  appendTusUpload,
  createTusUpload,
  downloadLfsObject,
  readTusUpload,
  verifyLfsUpload,
  type LfsObject,
} from "../packages/api/src/git/media-worker";
import {
  basicCredential,
  gitAccessTokenDelegate,
  gitAccessTokenFixture,
} from "./stubs/git-access-tokens";
import {
  type GitDurableStorage,
  handleLfsBatch,
  type LfsPart,
  type LfsRecord,
  lfsKey,
  MAX_LFS_OBJECT_BYTES,
  partKey,
} from "../packages/api/src/git/lfs";
import { ResumableSha256 } from "../packages/api/src/git/resumable-sha256";

const repoId = "12345678-1234-1234-1234-123456789abc";
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
class Storage implements GitDurableStorage {
  values = new Map<string, any>();
  alarm: number | null = null;
  async get<T>(key: string) {
    return structuredClone(this.values.get(key)) as T | undefined;
  }
  async put<T>(key: string, value: T) {
    this.values.set(key, structuredClone(value));
  }
  async delete(key: string | string[]) {
    for (const k of Array.isArray(key) ? key : [key]) this.values.delete(k);
  }
  async list<T>({
    prefix,
    startAfter,
    limit = Infinity,
  }: {
    prefix: string;
    startAfter?: string;
    limit?: number;
  }) {
    return new Map(
      [...this.values]
        .filter(([key]) => key.startsWith(prefix) && (!startAfter || key > startAfter))
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, limit),
    ) as Map<string, T>;
  }
  async getAlarm() {
    return this.alarm;
  }
  async setAlarm(time: number) {
    this.alarm = time;
  }
}

it("refreshes Git Durable Object credentials and cached storage across fetch and alarm events", async () => {
  const storage = new Storage();
  const key = vi.fn().mockResolvedValue("first-key");
  const secret = vi.fn().mockResolvedValue("store-secret");
  const requests: Request[] = [];
  vi.stubEnv("BEUTL_S3_ACCESS_KEY_ID", undefined);
  vi.stubEnv("BEUTL_S3_SECRET_ACCESS_KEY", undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      requests.push(request);
      return new URL(request.url).searchParams.has("list-type")
        ? new Response("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>")
        : new Response(null, { status: 404 });
    }),
  );
  try {
    const durable = new GitRepositoryDurableObject(
      { storage },
      {
        BEUTL_S3_ENDPOINT: "https://s3.example.test",
        BEUTL_S3_BUCKET: "test",
        BEUTL_S3_REGION: "test",
        BEUTL_S3_ACCESS_KEY_ID: { get: key },
        BEUTL_S3_SECRET_ACCESS_KEY: { get: secret },
      },
      undefined,
      {} as never,
    );
    const request = () =>
      new Request("https://git.internal/internal/git/browse/refs", {
        headers: { "x-beutl-repo-id": repoId, "x-beutl-git-scope": "read" },
      });
    for (const value of ["first-key", "rotated-key"]) {
      key.mockResolvedValue(value);
      requests.length = 0;
      expect((await durable.fetch(request())).status).toBe(200);
      expect(requests.length).toBeGreaterThan(0);
      expect(
        requests.every((r) => r.headers.get("authorization")?.includes(`Credential=${value}/`)),
      ).toBe(true);
    }
    // Keep the provider unavailable until the invocation exhausts its retries.
    secret.mockRejectedValue(new Error("unavailable"));
    await expect(durable.fetch(request())).rejects.toThrow(
      "Unable to resolve Secrets Store binding BEUTL_S3_SECRET_ACCESS_KEY",
    );
    // A failed read must not poison the serialized invocation queue.
    secret.mockResolvedValue("store-secret");
    expect((await durable.fetch(request())).status).toBe(200);
    await storage.delete("repoId");
    await durable.alarm();
    expect(key).toHaveBeenCalledTimes(5);
    expect(secret).toHaveBeenCalledTimes(7);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

const checksum = (hex: string) => Buffer.from(hex, "hex").toString("base64");
class Bucket {
  versions = new Map<string, { key: string; bytes: Uint8Array; size: number; checksum?: string }>();
  parts = new Map<number, Uint8Array>();
  uploads = 0;
  deletes = 0;
  completions = 0;
  failNextCompletion = false;
  pruned: string[][] = [];
  presigned: { key: string; size: number; sha256: string; expiresIn: number }[] = [];
  async presignUpload(key: string, size: number, sha256: string, expiresIn: number) {
    this.presigned.push({ key, size, sha256, expiresIn });
    return `https://b2.test/${key}?size=${size}&sha256=${sha256}`;
  }
  /** Emulates B2 enforcing the presigned length and the client's x-amz-checksum-sha256 header. */
  presignedPut(url: string, header: Record<string, string>, bytes: Uint8Array) {
    const target = new URL(url);
    const sha256 = target.searchParams.get("sha256")!;
    if (bytes.length !== Number(target.searchParams.get("size"))) return 403;
    if (header["x-amz-checksum-sha256"] !== checksum(sha256)) return 403;
    if (hash(bytes) !== sha256) return 400;
    this.versions.set(`put-${this.versions.size + 1}`, {
      key: target.pathname.slice(1),
      bytes,
      size: bytes.length,
      checksum: checksum(sha256),
    });
    return 200;
  }
  async createMultipartUpload(key: string) {
    return this.resumeMultipartUpload(key, "upload-1");
  }
  resumeMultipartUpload(key: string, uploadId: string) {
    return {
      uploadId,
      uploadPart: async (partNumber: number, stream: ReadableStream, length: number) => {
        const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
        expect(bytes.length).toBe(length);
        this.uploads++;
        this.parts.set(partNumber, bytes);
        return { partNumber, etag: `etag-${partNumber}` };
      },
      complete: async (parts: { partNumber: number; etag: string }[]) => {
        if (this.failNextCompletion) {
          this.failNextCompletion = false;
          throw new Error("B2 completion response lost");
        }
        this.completions++;
        // Like B2, assemble exactly the listed parts in order, each with its own ETag.
        expect(parts.map((part) => part.partNumber)).toEqual(
          [...this.parts.keys()].sort((a, b) => a - b),
        );
        for (const part of parts) expect(part.etag).toBe(`etag-${part.partNumber}`);
        const size = parts.reduce((n, part) => n + this.parts.get(part.partNumber)!.length, 0);
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const part of parts) {
          bytes.set(this.parts.get(part.partNumber)!, offset);
          offset += this.parts.get(part.partNumber)!.length;
        }
        this.versions.set("version-1", { key, bytes, size });
        return { size, versionId: "version-1" };
      },
      abort: async () => {
        this.parts.clear();
      },
    };
  }
  async head(key: string, versionId?: string, options?: { checksum?: boolean }) {
    const id = versionId ?? [...this.versions].filter(([, v]) => v.key === key).at(-1)?.[0];
    const entry = id ? this.versions.get(id) : undefined;
    return entry
      ? {
          size: entry.size,
          versionId: id,
          ...(options?.checksum ? { checksumSha256: entry.checksum } : {}),
        }
      : null;
  }
  async put(key: string, bytes: Uint8Array) {
    this.versions.set(`put-${this.versions.size + 1}`, { key, bytes, size: bytes.length });
  }
  async download(key: string, versionId: string, method: string, range?: string) {
    const entry = this.versions.get(versionId)!;
    expect(entry.key).toBe(key);
    let start = 0,
      end = entry.bytes.length - 1,
      status = 200;
    if (range) {
      const [first, last] = range.slice(6).split("-");
      start = first ? Number(first) : Math.max(0, entry.bytes.length - Number(last));
      end = first && last ? Math.min(Number(last), end) : end;
      status = 206;
      if (start >= entry.bytes.length || end < start || (!first && last === "0"))
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${entry.size}` },
        });
    }
    const bytes = entry.bytes.slice(start, end + 1);
    return new Response(method === "HEAD" ? null : bytes, {
      status,
      headers: {
        "Content-Length": String(bytes.length),
        ETag: '"version-1"',
        "Content-Type": "application/octet-stream",
        "Last-Modified": "Sat, 03 Oct 2026 10:00:00 GMT",
        ...(range ? { "Content-Range": `bytes ${start}-${end}/${entry.size}` } : {}),
      },
    });
  }
  async delete(key: string) {
    this.deletes++;
    for (const [v, entry] of this.versions) if (entry.key === key) this.versions.delete(v);
  }
  async cleanupMultipartUploads() {}
  async pruneVersions(_key: string, keep: string[]) {
    this.pruned.push(keep);
  }
  async list() {
    return { objects: [], truncated: false };
  }
}
function fixture(
  env: ConstructorParameters<typeof GitRepositoryDurableObject>[1] = {},
  reserveLfsBatch?: GitStorageAccounting["reserveLfsBatch"],
) {
  const storage = new Storage(),
    bucket = new Bucket();
  const accounting = {
    reserveLfs: vi.fn<GitStorageAccounting["reserveLfs"]>().mockResolvedValue("reserved"),
    reserveLfsBatch,
    commitLfs: vi.fn(async () => undefined),
    extendLfs: vi.fn(async () => undefined),
    releaseLfs: vi.fn(async () => undefined),
    releaseRepository: vi.fn(async () => undefined),
  };
  const durable = new GitRepositoryDurableObject(
    { storage },
    env,
    bucket as never,
    accounting as never,
  );
  const bodies: number[] = [],
    mediaCalls: string[] = [];
  const repository = gitRepositoryObject(
    {
      BEUTL_GIT_REPOSITORIES: {
        idFromName: (name) => name,
        get: () => ({
          fetch: async (r: Request) => {
            if (r.body) bodies.push((await r.clone().text()).length);
            const path = new URL(r.url).pathname;
            if (path.startsWith("/internal/git/media/"))
              mediaCalls.push(path.slice(path.lastIndexOf("/") + 1));
            return durable.fetch(r);
          },
        }),
      },
    },
    repoId,
  );
  const access = { repoId, ownerId: "owner", scope: "write" as const };
  const object = (oid: string): LfsObject => ({ bucket: bucket as never, repository, access, oid });
  async function reserve(oid: string, size: number) {
    const r = await repository.forward(
      new Request(`https://beutl.test/api/v3/git/${repoId}.git/info/lfs/objects/batch`, {
        method: "POST",
        headers: { Authorization: "Basic client-credential" },
        body: JSON.stringify({
          operation: "upload",
          transfers: ["beutl-tus"],
          objects: [{ oid, size }],
        }),
      }),
      access,
    );
    expect(r.status).toBe(200);
    const batch = await r.json();
    expect(batch.transfer).toBe("beutl-tus");
    // The client's own repository credential authorizes the transfer.
    expect(batch.objects[0].actions.upload.header).toEqual({
      Authorization: "Basic client-credential",
    });
    const base = `https://beutl.test/api/v3/git/${repoId}.git/info/lfs/objects/${oid}/tus`;
    const created = await createTusUpload(
      new Request(base, {
        method: "POST",
        headers: {
          "Tus-Resumable": "1.0.0",
          "Upload-Length": String(size),
        },
      }),
      object(oid),
    );
    expect(created.status).toBe(201);
    const record = await storage.get<LfsRecord>(`lfs:${oid}`);
    return { url: created.headers.get("location")!, record: record! };
  }
  async function transfer(
    url: string,
    oid: string,
    resource: string,
    offset: number,
    bytes?: Uint8Array,
    state?: string,
  ) {
    const request = new Request(url, {
      method: bytes ? "PATCH" : "HEAD",
      headers: {
        "Tus-Resumable": "1.0.0",
        ...(bytes
          ? {
              "Upload-Offset": String(offset),
              "Content-Length": String(bytes.length),
              "Content-Type": "application/offset+octet-stream",
            }
          : {}),
        ...(state === undefined ? {} : { "Beutl-Sha256-State": state }),
      },
      ...(bytes ? { body: bytes } : {}),
    });
    return bytes
      ? appendTusUpload(request, object(oid), resource)
      : readTusUpload(object(oid), resource);
  }
  async function batch(body: unknown) {
    const r = await repository.forward(
      new Request(`https://beutl.test/api/v3/git/${repoId}.git/info/lfs/objects/batch`, {
        method: "POST",
        headers: { Authorization: "Basic client-credential" },
        body: JSON.stringify(body),
      }),
      access,
    );
    return { status: r.status, body: await r.json() };
  }
  const verify = (oid: string, body: unknown) =>
    verifyLfsUpload(
      new Request(`https://beutl.test/api/v3/git/${repoId}.git/info/lfs/objects/${oid}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/vnd.git-lfs+json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      object(oid),
    );
  return {
    storage,
    bucket,
    accounting,
    durable,
    object,
    reserve,
    transfer,
    bodies,
    mediaCalls,
    batch,
    verify,
  };
}
describe("Worker media transfers and durable metadata", () => {
  it("uploads, verifies and streams a pinned version with Range and If-Range", async () => {
    const f = fixture(),
      bytes = new TextEncoder().encode("a private video"),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    const uploaded = await f.transfer(url, oid, record.resourceId, 0, bytes);
    expect(uploaded.status).toBe(204);
    expect(uploaded.headers.get("upload-verified")).toBe("true");
    expect(f.accounting.commitLfs).toHaveBeenCalledOnce();
    f.bucket.versions.set("unreferenced-newer", {
      key: lfsKey(repoId, oid),
      bytes: new Uint8Array([9]),
      size: 1,
    });
    const download = (range?: string, ifRange?: string, method = "GET") =>
      downloadLfsObject(
        new Request(url, {
          method,
          headers: {
            ...(range ? { Range: range } : {}),
            ...(ifRange ? { "If-Range": ifRange } : {}),
          },
        }),
        f.object(oid),
      );
    const response = await download("bytes=2-6");
    expect(response.status).toBe(206);
    expect(await response.text()).toBe("priva");
    expect(response.headers.get("content-range")).toBe(`bytes 2-6/${bytes.length}`);
    expect(response.headers.has("location")).toBe(false);
    expect((await download("bytes=-5")).status).toBe(206);
    expect((await download("bytes=999-")).status).toBe(416);
    expect((await download("bytes=0-1,4-5")).status).toBe(416);
    expect((await download("bytes=2-6", '"different"')).status).toBe(200);
    expect((await download("bytes=2-6", '"version-1"')).status).toBe(206);
    expect((await download(undefined, undefined, "HEAD")).body).toBeNull();
    expect(Math.max(...f.bodies)).toBeLessThan(1024);
    await f.durable.alarm();
    expect(f.bucket.pruned).toEqual([["version-1"]]);
    await f.durable.alarm();
    expect(f.bucket.pruned).toHaveLength(1);
  });
  it("downloads media as inert bytes whatever type its uploader stored", async () => {
    const f = fixture(),
      bytes = new TextEncoder().encode("<script>alert(document.domain)</script>"),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    expect((await f.transfer(url, oid, record.resourceId, 0, bytes)).status).toBe(204);
    // The stored type is the uploader's to choose.
    const stored = f.bucket.download.bind(f.bucket);
    f.bucket.download = async (...args: Parameters<typeof stored>) => {
      const response = await stored(...args);
      response.headers.set("Content-Type", "text/html");
      return response;
    };
    for (const method of ["GET", "HEAD"]) {
      const { headers } = await downloadLfsObject(new Request(url, { method }), f.object(oid));
      expect(headers.get("content-type")).toBe("application/octet-stream");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    }
  });
  it("rejects wrong offsets and hashes before publishing; only then releases bad data", async () => {
    const f = fixture(),
      bytes = new Uint8Array([1, 2, 3]),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    f.mediaCalls.length = 0;
    const wrong = await f.transfer(url, oid, record.resourceId, 1, bytes);
    expect(wrong.status).toBe(409);
    expect(wrong.headers.get("upload-offset")).toBe("0");
    expect(f.mediaCalls).toEqual(["part"]);
    expect(f.bucket.uploads).toBe(0);
    expect(
      (await f.transfer(url, oid, record.resourceId, 0, new Uint8Array([3, 2, 1]))).status,
    ).toBe(422);
    // The digest is checked before B2 assembles the parts, so nothing was published.
    expect(f.bucket.completions).toBe(0);
    expect(f.bucket.parts.size).toBe(0);
    expect(f.accounting.commitLfs).not.toHaveBeenCalled();
    expect(f.accounting.releaseLfs).toHaveBeenCalledOnce();
    expect(await f.storage.get(`lfs:${oid}`)).toBeUndefined();
    expect(await f.storage.get("lfsCount")).toBe(0);
  });
  it("validates PATCH headers before the DO checks the upload resource", async () => {
    const f = fixture(),
      bytes = new Uint8Array([1, 2, 3]),
      oid = hash(bytes);
    const base = `https://beutl.test/api/v3/git/${repoId}.git/info/lfs/objects/${oid}/tus`;
    const patch = (headers: Record<string, string>) =>
      appendTusUpload(
        new Request(base, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/offset+octet-stream",
            "Content-Length": "3",
            "Upload-Offset": "0",
            ...headers,
          },
          body: bytes,
        }),
        f.object(oid),
        "missing",
      );
    expect((await patch({ "Content-Type": "application/octet-stream" })).status).toBe(415);
    const badState = await patch({ "Beutl-Sha256-State": "invalid" });
    expect(badState.status).toBe(400);
    expect(await badState.text()).toBe("Invalid Beutl-Sha256-State");
    expect((await patch({ "Upload-Offset": "-1" })).status).toBe(400);
    expect((await patch({ "Content-Length": String(PART + 1) })).status).toBe(400);
    expect(f.mediaCalls).toEqual([]);

    expect((await patch({})).status).toBe(404);
    expect(f.mediaCalls).toEqual(["part"]);
    const { url, record } = await f.reserve(oid, bytes.length);
    expect((await f.transfer(url, oid, "wrong-resource", 0, bytes)).status).toBe(404);
    await f.storage.put(`lfs:${oid}`, { ...record, expiresAt: Date.now() - 1 });
    expect((await f.transfer(url, oid, record.resourceId, 0, bytes)).status).toBe(410);
  });
  it("recovers an accepted PATCH after its response was lost", async () => {
    const f = fixture(),
      bytes = new Uint8Array(5 * 1024 ** 2 + 1),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    expect((await f.transfer(url, oid, record.resourceId, 0, bytes.slice(0, -1))).status).toBe(204);
    const head = await f.transfer(url, oid, record.resourceId, 0);
    expect(head.headers.get("upload-offset")).toBe(String(bytes.length - 1));
    expect((await f.transfer(url, oid, record.resourceId, 0, bytes.slice(0, -1))).status).toBe(409);
    expect(
      (
        await f.transfer(url, oid, record.resourceId, bytes.length - 1, bytes.slice(-1))
      ).headers.get("upload-verified"),
    ).toBe("true");
  });
  it("continues the SHA-256 across PATCH requests and never reads stored bytes back", async () => {
    const f = fixture(),
      bytes = Uint8Array.from({ length: 10 * 1024 ** 2 + 77 }, (_, i) => (i * 31) % 251),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    const head = vi.spyOn(f.bucket, "head");
    f.mediaCalls.length = 0;
    // Part sizes that are not multiples of the SHA-256 block keep a tail in the stored state.
    const cut = 5 * 1024 ** 2 + 13;
    const first = await f.transfer(url, oid, record.resourceId, 0, bytes.slice(0, cut));
    expect(first.status).toBe(204);
    expect(first.headers.get("upload-verified")).toBe("false");
    expect(f.mediaCalls.splice(0)).toEqual(["part", "accept"]);
    const stored = (await f.storage.get<LfsRecord>(`lfs:${oid}`))!;
    expect(stored.offset).toBe(cut);
    expect(atob(stored.hash!.tail)).toHaveLength(cut % 64);
    const last = await f.transfer(url, oid, record.resourceId, cut, bytes.slice(cut));
    expect(last.status).toBe(204);
    expect(last.headers.get("upload-verified")).toBe("true");
    expect(f.mediaCalls).toEqual(["part", "accept"]);
    expect(await f.storage.get(`lfs:${oid}`)).toMatchObject({
      verified: true,
      versionId: "version-1",
      digest: oid,
    });
    expect(f.bucket.completions).toBe(1);
    expect(head).not.toHaveBeenCalled();
    expect(f.accounting.commitLfs).toHaveBeenCalledOnce();
  });
  it("retries completion from the stored receipt when B2 failed before assembly", async () => {
    const f = fixture(),
      bytes = new TextEncoder().encode("lost completion"),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    const bucketHead = vi.spyOn(f.bucket, "head");
    f.bucket.failNextCompletion = true;
    await expect(f.transfer(url, oid, record.resourceId, 0, bytes)).rejects.toThrow();
    expect(await f.storage.get(`lfs:${oid}`)).toMatchObject({
      offset: bytes.length,
      verified: false,
      digest: oid,
    });
    expect(bucketHead).toHaveBeenCalledExactlyOnceWith(lfsKey(repoId, oid));
    expect(f.bucket.completions).toBe(0);
    f.mediaCalls.length = 0;
    const head = await f.transfer(url, oid, record.resourceId, 0);
    expect(head.headers.get("upload-verified")).toBe("true");
    expect(f.mediaCalls).toEqual(["status", "complete"]);
    expect(bucketHead).toHaveBeenCalledOnce();
    expect(f.accounting.commitLfs).toHaveBeenCalledOnce();
  });
  it("recovers the pinned version when B2 completed but lost its response", async () => {
    const f = fixture(),
      bytes = new TextEncoder().encode("already assembled"),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    const resume = f.bucket.resumeMultipartUpload.bind(f.bucket);
    const original = resume(lfsKey(repoId, oid), "upload-1");
    const complete = vi
      .fn<typeof original.complete>()
      .mockImplementationOnce(async (parts) => {
        await original.complete(parts);
        throw new Error("B2 completion response lost after assembly");
      })
      .mockRejectedValueOnce(new Error("NoSuchUpload"));
    vi.spyOn(f.bucket, "resumeMultipartUpload").mockImplementation((key, uploadId) => ({
      ...resume(key, uploadId),
      complete,
    }));
    const bucketHead = vi
      .spyOn(f.bucket, "head")
      .mockRejectedValueOnce(new Error("B2 HEAD unavailable"));
    await expect(f.transfer(url, oid, record.resourceId, 0, bytes)).rejects.toThrow(
      "B2 HEAD unavailable",
    );
    expect(await f.storage.get(`lfs:${oid}`)).toMatchObject({
      offset: bytes.length,
      verified: false,
      digest: oid,
    });

    const head = await f.transfer(url, oid, record.resourceId, 0);
    expect(head.headers.get("upload-verified")).toBe("true");
    expect(await f.storage.get(`lfs:${oid}`)).toMatchObject({
      verified: true,
      versionId: "version-1",
    });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(bucketHead.mock.calls).toEqual([[lfsKey(repoId, oid)], [lfsKey(repoId, oid)]]);
    expect(f.bucket.completions).toBe(1);
    expect(f.accounting.commitLfs).toHaveBeenCalledOnce();
  });
  it.each([true, false])(
    "resolves S3 secrets on the final receipt (matching digest: %s)",
    async (matches) => {
      const key = vi.fn(async () => "access-key"),
        secret = vi.fn(async () => "secret-key");
      vi.stubEnv("BEUTL_S3_ACCESS_KEY_ID", undefined);
      vi.stubEnv("BEUTL_S3_SECRET_ACCESS_KEY", undefined);
      try {
        const f = fixture({
          BEUTL_S3_ACCESS_KEY_ID: { get: key },
          BEUTL_S3_SECRET_ACCESS_KEY: { get: secret },
        });
        const bytes = new Uint8Array([1, 2, 3]),
          oid = matches ? hash(bytes) : "a".repeat(64);
        const resourceId = crypto.randomUUID();
        const url = `https://beutl.test/api/v3/git/${repoId}.git/info/lfs/objects/${oid}/tus/${resourceId}`;
        await f.storage.put<LfsRecord>(`lfs:${oid}`, {
          resourceId,
          size: bytes.length,
          expiresAt: Date.now() + 60_000,
          verified: false,
          offset: 0,
          partCount: 0,
          uploadId: "upload-1",
        });

        const response = await f.transfer(url, oid, resourceId, 0, bytes);
        expect(f.mediaCalls).toEqual(["part", "accept"]);
        expect(key).toHaveBeenCalledOnce();
        expect(secret).toHaveBeenCalledOnce();
        if (matches) {
          expect(response.status).toBe(204);
          expect(response.headers.get("upload-verified")).toBe("true");
        } else {
          expect(response.status).toBe(422);
          expect(await response.text()).toBe("LFS SHA-256 mismatch");
          expect(await f.storage.get(`lfs:${oid}`)).toBeUndefined();
          expect(await f.storage.get("lfsCount")).toBeUndefined();
          expect(f.accounting.releaseLfs).toHaveBeenCalledExactlyOnceWith(repoId, oid);
        }
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );
  it("keeps the reservation of an upload that is still making progress", async () => {
    const f = fixture(),
      bytes = Uint8Array.from({ length: 10 * 1024 ** 2 }, (_, i) => i % 199),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    await f.transfer(url, oid, record.resourceId, 0, bytes.slice(0, 5 * 1024 ** 2));
    expect(f.accounting.extendLfs).not.toHaveBeenCalled();
    // Most of the lifetime has passed, as it does for a very large upload.
    const nearlyExpired = Date.now() + 60 * 60_000;
    await f.storage.put(`lfs:${oid}`, {
      ...(await f.storage.get<LfsRecord>(`lfs:${oid}`))!,
      expiresAt: nearlyExpired,
    });
    f.accounting.extendLfs.mockRejectedValueOnce(new Error("database unavailable"));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const last = await f.transfer(
      url,
      oid,
      record.resourceId,
      5 * 1024 ** 2,
      bytes.slice(5 * 1024 ** 2),
    );
    error.mockRestore();
    expect(last.headers.get("upload-verified")).toBe("true");
    const stored = (await f.storage.get<LfsRecord>(`lfs:${oid}`))!;
    expect(stored.expiresAt).toBeGreaterThan(nearlyExpired + 22 * 60 * 60_000);
    expect(f.accounting.extendLfs).toHaveBeenCalledWith(repoId, oid, stored.expiresAt);
  });
  it("needs the 10,000th part to finish the upload", async () => {
    const f = fixture(),
      size = 10_000 * 5 * 1024 ** 2 + 1,
      oid = "e".repeat(64);
    const { url, record } = await f.reserve(oid, size);
    const offset = size - 5 * 1024 ** 2 - 1;
    await f.storage.put(`lfs:${oid}`, { ...record, offset, partCount: 9_999 });
    const short = await f.transfer(
      url,
      oid,
      record.resourceId,
      offset,
      new Uint8Array(5 * 1024 ** 2),
    );
    expect(short.status).toBe(400);
    expect(await short.text()).toBe("The upload needs larger parts to fit in 10,000");
    expect(f.bucket.uploads).toBe(0);
  });
  it("finishes empty files when they are created and preserves earlier alarms", async () => {
    const f = fixture(),
      oid = hash(new Uint8Array());
    f.storage.alarm = Date.now() + 1000;
    const earlier = f.storage.alarm;
    const { url, record } = await f.reserve(oid, 0);
    expect(record).toMatchObject({ verified: true, versionId: "put-1" });
    expect(f.accounting.commitLfs).toHaveBeenCalledOnce();
    expect(f.storage.alarm).toBe(earlier);
    expect((await f.transfer(url, oid, record.resourceId, 0)).headers.get("upload-verified")).toBe(
      "true",
    );
    const other = fixture(),
      wrong = "f".repeat(64);
    await other.batch({
      operation: "upload",
      transfers: ["beutl-tus"],
      objects: [{ oid: wrong, size: 0 }],
    });
    const created = await createTusUpload(
      new Request(`https://beutl.test/api/v3/git/${repoId}.git/info/lfs/objects/${wrong}/tus`, {
        method: "POST",
        headers: { "Tus-Resumable": "1.0.0", "Upload-Length": "0" },
      }),
      other.object(wrong),
    );
    expect(created.status).toBe(422);
    expect(await other.storage.get(`lfs:${wrong}`)).toBeUndefined();
  });
  it("requires a write access token for tus uploads", async () => {
    const oid = "b".repeat(64);
    const read = await gitAccessTokenFixture({ repoId, scope: "read" });
    const write = await gitAccessTokenFixture({ repoId, scope: "write" });
    const elsewhere = await gitAccessTokenFixture({
      repoId: "87654321-4321-4321-4321-cba987654321",
    });
    const moved = await gitAccessTokenFixture({
      repoId,
      repository: { ownerId: "new-owner", deletedAt: null },
    });
    const env = {
      BEUTL_GIT_ENABLED: "true",
      BEUTL_S3_ENDPOINT: "https://s3.us-east-005.backblazeb2.com/",
      BEUTL_S3_REGION: "us-east-005",
      BEUTL_S3_BUCKET: "beutl-test",
      BEUTL_S3_ACCESS_KEY_ID: "test",
      BEUTL_S3_SECRET_ACCESS_KEY: "test",
      BEUTL_GIT_REPOSITORIES: { idFromName: (v: string) => v, get: vi.fn() },
    };
    const db = {
      gitAccessToken: gitAccessTokenDelegate([read.row, write.row, elsewhere.row, moved.row]),
    };
    await runWithDbProvider(
      async () => db as never,
      async () => {
        const url = `https://beutl.test/api/v3/git/${repoId}.git/info/lfs/objects/${oid}/tus`;
        const send = (token: string) =>
          api.fetch(
            new Request(url, {
              method: "POST",
              headers: { Authorization: basicCredential(token), "Tus-Resumable": "1.0.0" },
            }),
            env,
          );
        const readOnly = await send(read.token);
        expect(readOnly.status).toBe(403);
        expect(readOnly.headers.get("tus-resumable")).toBe("1.0.0");
        expect((await send(elsewhere.token)).status).toBe(401);
        // A token stops working once its repository changes owner.
        expect((await send(moved.token)).status).toBe(404);
        expect(env.BEUTL_GIT_REPOSITORIES.get).not.toHaveBeenCalled();
      },
    );
  });
});

const PART = 32 * 1024 ** 2;
/** The SHA-256 chaining words after `length` bytes, as a parallel tus client names them. */
function stateAfter(bytes: Uint8Array, length: number) {
  const sha = new ResumableSha256();
  sha.update(bytes.subarray(0, length));
  return sha
    .snapshot()
    .words.map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}
/** The state a client names, as the repository object stores it. */
const words = (state: string) => ({
  words: [...state.matchAll(/.{8}/gu)].map(([word]) => Number.parseInt(word, 16)),
  tail: "",
});
function media(size: number) {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 7 + (i >>> 13)) % 251;
  return bytes;
}

describe("Parallel tus parts", () => {
  it("resolves DO storage credentials only when a media receipt needs to discard an upload", async () => {
    const key = vi.fn(async () => "access-key"),
      secret = vi.fn(async () => "secret-key");
    vi.stubEnv("BEUTL_S3_ACCESS_KEY_ID", undefined);
    vi.stubEnv("BEUTL_S3_SECRET_ACCESS_KEY", undefined);
    try {
      const f = fixture({
        BEUTL_S3_ACCESS_KEY_ID: { get: key },
        BEUTL_S3_SECRET_ACCESS_KEY: { get: secret },
      });
      const oid = "a".repeat(64),
        { repository, access } = f.object(oid);
      const resourceId = crypto.randomUUID();
      await f.storage.put<LfsRecord>(`lfs:${oid}`, {
        resourceId,
        size: PART + 1,
        expiresAt: Date.now() + 60_000,
        verified: false,
        parallel: true,
        offset: 0,
        partCount: 0,
        uploadId: "upload-1",
      });
      const lease = () =>
        repository.media(access, oid, "part", { resourceId, offset: 0, length: PART });
      expect((await repository.media(access, oid, "status")).status).toBe(200);
      const { leaseId, partNumber } = await (await lease()).json();
      expect(
        (await repository.media(access, oid, "cancel", { resourceId, leaseId, partNumber })).status,
      ).toBe(200);
      const first = await (await lease()).json();
      expect(key).not.toHaveBeenCalled();
      expect(secret).not.toHaveBeenCalled();

      await f.storage.put<LfsPart>(partKey(oid, 2), {
        partNumber: 2,
        length: 1,
        etag: "tail",
        digest: oid,
        start: { words: Array(8).fill(1), tail: "" },
      });
      const response = await repository.media(access, oid, "accept", {
        resourceId,
        leaseId: first.leaseId,
        partNumber: 1,
        etag: "first",
        hash: { words: Array(8).fill(0), tail: "" },
      });
      expect(response.status).toBe(422);
      expect(await response.text()).toBe("LFS SHA-256 mismatch");
      expect(key).toHaveBeenCalledOnce();
      expect(secret).toHaveBeenCalledOnce();
      expect(f.accounting.releaseLfs).toHaveBeenCalledExactlyOnceWith(repoId, oid);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("accepts 32 MiB parts out of order and publishes once they join up", async () => {
    const f = fixture(),
      bytes = media(2 * PART + 1000),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    f.mediaCalls.length = 0;
    const part = (n: number) =>
      f.transfer(
        url,
        oid,
        record.resourceId,
        n * PART,
        bytes.subarray(n * PART, Math.min(bytes.length, (n + 1) * PART)),
        stateAfter(bytes, n * PART),
      );
    const last = await part(2);
    expect(last.status).toBe(204);
    expect(last.headers.get("upload-offset")).toBe("0");
    expect(last.headers.get("beutl-part-size")).toBe(String(PART));
    expect((await part(1)).headers.get("upload-offset")).toBe("0");
    const first = await part(0);
    expect(first.status).toBe(204);
    expect(first.headers.get("upload-offset")).toBe(String(bytes.length));
    expect(first.headers.get("upload-verified")).toBe("true");
    expect(f.mediaCalls).toEqual(["part", "accept", "part", "accept", "part", "accept"]);
    expect(f.bucket.completions).toBe(1);
    expect(hash(f.bucket.versions.get("version-1")!.bytes)).toBe(oid);
    expect(f.accounting.commitLfs).toHaveBeenCalledOnce();
    expect([...f.storage.values.keys()].filter((key) => key.startsWith("part:"))).toEqual([]);
  });
  it("resumes from the SHA-256 state HEAD reports for the accepted offset", async () => {
    const f = fixture(),
      bytes = media(PART + 1000),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    expect(
      (await f.transfer(url, oid, record.resourceId, 0)).headers.has("beutl-sha256-state"),
    ).toBe(false);
    await f.transfer(url, oid, record.resourceId, 0, bytes.subarray(0, PART), stateAfter(bytes, 0));
    const head = await f.transfer(url, oid, record.resourceId, 0);
    expect(head.headers.get("upload-offset")).toBe(String(PART));
    expect(head.headers.get("beutl-sha256-state")).toBe(stateAfter(bytes, PART));
    const last = await f.transfer(
      url,
      oid,
      record.resourceId,
      PART,
      bytes.subarray(PART),
      head.headers.get("beutl-sha256-state")!,
    );
    expect(last.headers.get("upload-verified")).toBe("true");
  });
  it("discards the upload when a part starts from a state the bytes before it never reached", async () => {
    const f = fixture(),
      bytes = media(PART + 1000),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    // The genuine tail and its genuine starting state hash to the OID; only the
    // check against the first part's bytes shows they are not what came before.
    const tail = await f.transfer(
      url,
      oid,
      record.resourceId,
      PART,
      bytes.subarray(PART),
      stateAfter(bytes, PART),
    );
    expect(tail.status).toBe(204);
    const replaced = bytes.slice(0, PART).map((byte) => byte ^ 1);
    const first = await f.transfer(url, oid, record.resourceId, 0, replaced, stateAfter(bytes, 0));
    expect(first.status).toBe(422);
    expect(await first.text()).toBe("LFS SHA-256 mismatch");
    expect(f.bucket.completions).toBe(0);
    expect(f.accounting.commitLfs).not.toHaveBeenCalled();
    expect(f.accounting.releaseLfs).toHaveBeenCalledOnce();
    expect(await f.storage.get(`lfs:${oid}`)).toBeUndefined();
  });
  it("takes only whole parts at part boundaries, and only after whole parts", async () => {
    const f = fixture(),
      bytes = media(2 * PART + 1000),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    const send = (offset: number, length: number, state = stateAfter(bytes, offset)) =>
      f.transfer(
        url,
        oid,
        record.resourceId,
        offset,
        bytes.subarray(offset, offset + length),
        state,
      );
    expect((await send(PART, 5 * 1024 ** 2)).status).toBe(400);
    const wrong = await send(PART + 64, PART);
    expect(wrong.status).toBe(409);
    expect(wrong.headers.get("upload-offset")).toBe("0");
    expect((await send(PART, PART, "not a state")).status).toBe(400);
    expect(f.bucket.uploads).toBe(0);
    // An upload that began with a shorter sequential part cannot number later parts by offset.
    const other = fixture(),
      otherBytes = media(2 * PART),
      otherOid = hash(otherBytes);
    const started = await other.reserve(otherOid, otherBytes.length);
    expect(
      (
        await other.transfer(
          started.url,
          otherOid,
          started.record.resourceId,
          0,
          otherBytes.subarray(0, 5 * 1024 ** 2),
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await other.transfer(
          started.url,
          otherOid,
          started.record.resourceId,
          PART,
          otherBytes.subarray(PART),
          stateAfter(otherBytes, PART),
        )
      ).status,
    ).toBe(409);
  });
  it("passes a part that is being sent again only once that upload settles", async () => {
    const f = fixture(),
      bytes = media(PART + 1000),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    const repository = f.object(oid).repository,
      access = { repoId, ownerId: "owner", scope: "write" as const };
    await f.transfer(
      url,
      oid,
      record.resourceId,
      PART,
      bytes.subarray(PART),
      stateAfter(bytes, PART),
    );
    // The same part is sent again; its new bytes could replace the stored part at any moment.
    const again = await (
      await repository.media(access, oid, "part", {
        resourceId: record.resourceId,
        offset: PART,
        length: 1000,
        start: words(stateAfter(bytes, PART)),
      })
    ).json();
    const first = await f.transfer(
      url,
      oid,
      record.resourceId,
      0,
      bytes.subarray(0, PART),
      stateAfter(bytes, 0),
    );
    expect(first.headers.get("upload-offset")).toBe(String(PART));
    expect(first.headers.get("upload-verified")).toBe("false");
    // The resend fails, so the earlier receipt stands and completes the object.
    expect(
      (
        await repository.media(access, oid, "cancel", {
          resourceId: record.resourceId,
          leaseId: again.leaseId,
          partNumber: again.partNumber,
        })
      ).status,
    ).toBe(200);
    expect(f.bucket.completions).toBe(0);
    f.mediaCalls.length = 0;
    expect((await f.transfer(url, oid, record.resourceId, 0)).headers.get("upload-verified")).toBe(
      "true",
    );
    expect(f.mediaCalls).toEqual(["status", "complete"]);
    expect(hash(f.bucket.versions.get("version-1")!.bytes)).toBe(oid);
  });
  it("refuses a late receipt for a part the accepted offset already passed", async () => {
    const f = fixture(),
      bytes = media(2 * PART + 1000),
      oid = hash(bytes);
    const { url, record } = await f.reserve(oid, bytes.length);
    const repository = f.object(oid).repository,
      access = { repoId, ownerId: "owner", scope: "write" as const };
    const part = (n: number) =>
      f.transfer(
        url,
        oid,
        record.resourceId,
        n * PART,
        bytes.subarray(n * PART, Math.min(bytes.length, (n + 1) * PART)),
        stateAfter(bytes, n * PART),
      );
    await part(1);
    const again = await (
      await repository.media(access, oid, "part", {
        resourceId: record.resourceId,
        offset: PART,
        length: PART,
        start: words(stateAfter(bytes, PART)),
      })
    ).json();
    // The resend outlives its lease, so the accepted offset passes the earlier receipt.
    const key = partKey(oid, 2),
      stored = (await f.storage.get<LfsPart>(key))!;
    await f.storage.put(key, { ...stored, lease: { ...stored.lease!, until: Date.now() - 1 } });
    expect((await part(0)).headers.get("upload-offset")).toBe(String(2 * PART));
    const late = await repository.media(access, oid, "accept", {
      resourceId: record.resourceId,
      leaseId: again.leaseId,
      partNumber: 2,
      etag: "etag-replaced",
      hash: { words: Array(8).fill(0), tail: "" },
    });
    expect(late.status).toBe(409);
    expect((await f.storage.get<LfsPart>(key))!.etag).toBe("etag-2");
    expect((await part(2)).headers.get("upload-verified")).toBe("true");
    expect(hash(f.bucket.versions.get("version-1")!.bytes)).toBe(oid);
  });
  it("holds each part for one request at a time", async () => {
    const f = fixture(),
      bytes = media(2 * PART),
      oid = hash(bytes);
    const { record } = await f.reserve(oid, bytes.length);
    const repository = f.object(oid).repository,
      access = { repoId, ownerId: "owner", scope: "write" as const };
    const start = words(stateAfter(bytes, PART));
    const lease = () =>
      repository.media(access, oid, "part", {
        resourceId: record.resourceId,
        offset: PART,
        length: PART,
        start,
      });
    const held = await lease();
    expect(held.status).toBe(200);
    expect((await lease()).status).toBe(423);
    const { leaseId, partNumber } = await held.json();
    expect(partNumber).toBe(2);
    expect(
      (
        await repository.media(access, oid, "cancel", {
          resourceId: record.resourceId,
          leaseId,
          partNumber,
        })
      ).status,
    ).toBe(200);
    expect((await lease()).status).toBe(200);
  });
});

describe("LFS batch admission", () => {
  const upload = (objects: { oid: string; size: number }[]) => ({
    operation: "upload",
    transfers: ["beutl-tus"],
    objects,
  });

  it("reserves distinct objects once, preserves response order, and caches the object count", async () => {
    const first = { oid: "a".repeat(64), size: 1 },
      denied = { oid: "b".repeat(64), size: 2 };
    const existing = { oid: "c".repeat(64), size: 3 },
      next = { oid: "d".repeat(64), size: 4 };
    const reserveLfsBatch = vi
      .fn<NonNullable<GitStorageAccounting["reserveLfsBatch"]>>()
      .mockResolvedValueOnce(
        new Map([
          [first.oid, "reserved"],
          [denied.oid, "overQuota"],
          [existing.oid, "existing"],
        ]),
      )
      .mockResolvedValueOnce(new Map([[next.oid, "reserved"]]));
    const f = fixture({}, reserveLfsBatch);
    const list = vi.spyOn(f.storage, "list"),
      get = vi.spyOn(f.storage, "get"),
      put = vi.spyOn(f.storage, "put");
    const getAlarm = vi.spyOn(f.storage, "getAlarm");
    const mismatch = { ...first, size: 5 };
    const result = await f.batch(upload([first, denied, first, mismatch, existing, denied]));
    expect(result.status).toBe(200);
    expect(result.body.transfer).toBe("beutl-tus");
    const [a, b, duplicate, conflict, c, duplicateDenied] = result.body.objects;
    expect(a).toMatchObject({
      ...first,
      authenticated: true,
      actions: { upload: { href: expect.stringMatching(/\/tus$/u) } },
    });
    expect(duplicate).toEqual(a);
    expect(b).toEqual({
      ...denied,
      error: { code: 413, message: "Account storage quota exceeded" },
    });
    expect(duplicateDenied).toEqual(b);
    expect(conflict).toEqual({
      ...mismatch,
      error: { code: 409, message: "LFS size differs from its reservation" },
    });
    expect(c).toMatchObject({ ...existing, authenticated: true });
    expect(get.mock.calls.filter(([key]) => key.startsWith("lfs:"))).toEqual(
      [first, denied, existing].map(({ oid }) => [`lfs:${oid}`]),
    );
    const { expiresAt } = reserveLfsBatch.mock.calls[0][0].items[0];
    expect(reserveLfsBatch).toHaveBeenCalledExactlyOnceWith({
      repoId,
      ownerId: "owner",
      maxReservations: 10_000,
      items: [first, denied, existing].map((object) => ({ ...object, expiresAt })),
    });
    expect(put.mock.calls.filter(([key]) => key === "lfsCount")).toEqual([
      ["lfsCount", 0],
      ["lfsCount", 2],
    ]);
    expect(getAlarm).toHaveBeenCalledOnce();
    expect(f.storage.alarm).toBe(expiresAt + 1000);

    const second = await f.batch(upload([existing, next]));
    expect(second.body.objects).toMatchObject([
      { ...existing, authenticated: true },
      { ...next, authenticated: true },
    ]);
    expect(reserveLfsBatch).toHaveBeenCalledTimes(2);
    expect(reserveLfsBatch.mock.calls[1][0].items).toEqual([
      { ...next, expiresAt: expect.any(Number) },
    ]);
    expect(f.accounting.reserveLfs).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledExactlyOnceWith({ prefix: "lfs:" });
    expect(await f.storage.get("lfsCount")).toBe(3);
  });

  it("admits unique objects in request order and rechecks a full counter after a direct deletion", async () => {
    const f = fixture(),
      list = vi.spyOn(f.storage, "list");
    const first = { oid: "a".repeat(64), size: 1 },
      next = { oid: "b".repeat(64), size: 1 };
    const stored = {
      size: 1,
      expiresAt: 0,
      verified: true,
      resourceId: "existing",
      offset: 1,
      partCount: 1,
    };
    for (let i = 0; i < 9999; i++) {
      f.storage.values.set(`lfs:${i.toString(16).padStart(64, "0")}`, stored);
    }
    const { body } = await f.batch(upload([first, first, next]));
    expect(body.objects[0]).toMatchObject({ ...first, authenticated: true });
    expect(body.objects[1]).toEqual(body.objects[0]);
    expect(body.objects[2]).toEqual({
      ...next,
      error: { code: 413, message: "Repositories are limited to 10,000 LFS objects" },
    });
    expect(await f.storage.get("lfsCount")).toBe(10_000);
    expect(list).toHaveBeenCalledExactlyOnceWith({ prefix: "lfs:" });

    await f.storage.delete(`lfs:${first.oid}`);
    const admitted = await f.batch(upload([next]));
    expect(admitted.body.objects[0]).toMatchObject({ ...next, authenticated: true });
    expect(await f.storage.get("lfsCount")).toBe(10_000);
    expect(list.mock.calls).toEqual([[{ prefix: "lfs:" }], [{ prefix: "lfs:" }]]);
    expect(f.accounting.reserveLfs.mock.calls.map(([input]) => input.oid)).toEqual([
      first.oid,
      next.oid,
    ]);
  });

  it.each([false, true])(
    "does not spend the last LFS object slot on an over-quota item (batch=%s)",
    async (batched) => {
      const tooLarge = { oid: "a".repeat(64), size: 100 },
        fits = { oid: "b".repeat(64), size: 1 },
        extra = { oid: "c".repeat(64), size: 1 };
      const reserveLfsBatch = batched
        ? vi.fn<NonNullable<GitStorageAccounting["reserveLfsBatch"]>>(
            async ({ items, maxReservations = Infinity }) => {
              const results = new Map<
                string,
                "reserved" | "existing" | "overQuota" | "limitReached"
              >();
              let admitted = 0;
              for (const entry of items) {
                if (admitted >= maxReservations) results.set(entry.oid, "limitReached");
                else if (entry.oid === tooLarge.oid) results.set(entry.oid, "overQuota");
                else {
                  results.set(entry.oid, "reserved");
                  admitted++;
                }
              }
              return results;
            },
          )
        : undefined;
      const f = fixture({}, reserveLfsBatch);
      if (!batched)
        f.accounting.reserveLfs.mockImplementation(async ({ oid }) =>
          oid === tooLarge.oid ? "overQuota" : "reserved",
        );
      const stored = {
        size: 1,
        expiresAt: 0,
        verified: true,
        resourceId: "existing",
        offset: 1,
        partCount: 1,
      };
      for (let i = 0; i < 9999; i++) {
        f.storage.values.set(`lfs:${i.toString(16).padStart(64, "0")}`, stored);
      }
      const { body } = await f.batch(upload([tooLarge, fits, extra]));
      expect(body.objects[0]).toEqual({
        ...tooLarge,
        error: { code: 413, message: "Account storage quota exceeded" },
      });
      expect(body.objects[1]).toMatchObject({ ...fits, authenticated: true });
      expect(body.objects[2]).toEqual({
        ...extra,
        error: { code: 413, message: "Repositories are limited to 10,000 LFS objects" },
      });
      expect(await f.storage.get("lfsCount")).toBe(10_000);
      if (batched)
        expect(reserveLfsBatch).toHaveBeenCalledWith(
          expect.objectContaining({ maxReservations: 1 }),
        );
      else
        expect(f.accounting.reserveLfs.mock.calls.map(([input]) => input.oid)).toEqual([
          tooLarge.oid,
          fits.oid,
        ]);
    },
  );

  it("releases expired records before reserving replacements and clears the count on repository deletion", async () => {
    const f = fixture(),
      obj = { oid: "a".repeat(64), size: 1 },
      other = { oid: "b".repeat(64), size: 2 };
    await f.batch(upload([obj]));
    const expired = { ...(await f.storage.get<LfsRecord>(`lfs:${obj.oid}`))!, expiresAt: 0 };
    await f.storage.put(`lfs:${obj.oid}`, expired);
    const replacement = { ...obj, size: 2 };
    expect((await f.batch(upload([other, replacement, replacement]))).body.objects).toMatchObject([
      { ...other, authenticated: true },
      { ...replacement, authenticated: true },
      { ...replacement, authenticated: true },
    ]);
    expect(f.accounting.releaseLfs).toHaveBeenCalledExactlyOnceWith(repoId, obj.oid);
    expect(f.accounting.releaseLfs.mock.invocationCallOrder[0]).toBeLessThan(
      f.accounting.reserveLfs.mock.invocationCallOrder[1],
    );
    expect(await f.storage.get<LfsRecord>(`lfs:${obj.oid}`)).toMatchObject({ size: 2 });
    expect(await f.storage.get("lfsCount")).toBe(2);

    const deleted = await f.durable.fetch(
      new Request("https://git.internal/internal/git/cleanup", {
        method: "DELETE",
        headers: { "x-beutl-repo-id": repoId, "x-beutl-git-scope": "admin" },
      }),
    );
    expect(deleted.status).toBe(202);
    expect(await f.storage.get("lfsCount")).toBeUndefined();
  });
});

describe("Stock Git LFS basic transfers", () => {
  it("presigns a length- and checksum-bound B2 PUT and publishes it once verified", async () => {
    const f = fixture(),
      bytes = new TextEncoder().encode("a stock git-lfs upload"),
      oid = hash(bytes);
    const reserved = await f.batch({
      operation: "upload",
      transfers: ["lfs-standalone-file", "basic", "ssh"],
      objects: [{ oid, size: bytes.length }],
    });
    expect(reserved.status).toBe(200);
    expect(reserved.body.transfer).toBe("basic");
    const [entry] = reserved.body.objects;
    expect(entry.authenticated).toBe(true);
    expect(entry.actions.upload.header).toEqual({ "x-amz-checksum-sha256": checksum(oid) });
    expect(entry.actions.verify).toMatchObject({
      header: { Authorization: "Basic client-credential" },
      href: `https://beutl.test/api/v3/git/${repoId}.git/info/lfs/objects/${oid}/verify`,
    });
    expect(f.bucket.presigned).toEqual([
      { key: lfsKey(repoId, oid), size: bytes.length, sha256: oid, expiresIn: 3600 },
    ]);
    expect(Date.parse(entry.actions.upload.expires_at) - Date.now()).toBeLessThanOrEqual(3600_000);
    expect(f.accounting.reserveLfs).toHaveBeenCalledOnce();

    // Verification before the PUT finds nothing to publish.
    expect((await f.verify(oid, { oid, size: bytes.length })).status).toBe(404);
    expect(
      f.bucket.presignedPut(entry.actions.upload.href, entry.actions.upload.header, bytes),
    ).toBe(200);
    expect((await f.verify(oid, { oid, size: bytes.length })).status).toBe(200);
    expect(await f.storage.get(`lfs:${oid}`)).toMatchObject({ verified: true, versionId: "put-1" });
    expect((await f.verify(oid, { oid, size: bytes.length })).status).toBe(200);
    expect(f.accounting.commitLfs).toHaveBeenCalledOnce();

    const again = await f.batch({ operation: "upload", objects: [{ oid, size: bytes.length }] });
    expect(again.body.objects).toEqual([{ oid, size: bytes.length }]);
    const download = (
      await f.batch({ operation: "download", objects: [{ oid, size: bytes.length }] })
    ).body.objects[0];
    expect(
      await (
        await downloadLfsObject(new Request(download.actions.download.href), f.object(oid))
      ).text(),
    ).toBe("a stock git-lfs upload");
  });
  it("publishes only an object B2 stored with the reserved length and SHA-256", async () => {
    const f = fixture(),
      bytes = new Uint8Array([1, 2, 3]),
      oid = hash(bytes);
    const [entry] = (await f.batch({ operation: "upload", objects: [{ oid, size: 3 }] })).body
      .objects;
    expect(
      f.bucket.presignedPut(
        entry.actions.upload.href,
        entry.actions.upload.header,
        new Uint8Array([1, 2, 3, 4]),
      ),
    ).toBe(403);
    expect(
      f.bucket.presignedPut(
        entry.actions.upload.href,
        entry.actions.upload.header,
        new Uint8Array([3, 2, 1]),
      ),
    ).toBe(400);
    // A tus multipart completion at the same key has no stored checksum.
    f.bucket.versions.set("version-1", { key: lfsKey(repoId, oid), bytes, size: 3 });
    const unverified = await f.verify(oid, { oid, size: 3 });
    expect(unverified.status).toBe(404);
    expect(unverified.headers.get("content-type")).toBe("application/vnd.git-lfs+json");
    expect(await unverified.json()).toEqual({ message: "LFS object has not been uploaded" });
    expect((await f.verify(oid, { oid, size: 4 })).status).toBe(422);
    expect((await f.verify(oid, { oid: "f".repeat(64), size: 3 })).status).toBe(422);
    expect((await f.verify(oid, "{")).status).toBe(400);
    expect(f.accounting.commitLfs).not.toHaveBeenCalled();
    expect(await f.storage.get(`lfs:${oid}`)).toMatchObject({ verified: false });
    await f.storage.put(`lfs:${oid}`, {
      ...(await f.storage.get<LfsRecord>(`lfs:${oid}`))!,
      expiresAt: Date.now() - 1,
    });
    expect((await f.verify(oid, { oid, size: 3 })).status).toBe(410);
  });
  it("keeps the reservation of a wrong upload while B2 still accepts its presigned PUT", async () => {
    const f = fixture(),
      bytes = new Uint8Array([1, 2, 3]),
      oid = hash(bytes);
    const [entry] = (await f.batch({ operation: "upload", objects: [{ oid, size: 3 }] })).body
      .objects;
    const { url, record } = await f.reserve(oid, 3);
    const urlUntil = Date.parse(entry.actions.upload.expires_at);
    expect(record.uploadUrlUntil).toBeGreaterThanOrEqual(urlUntil);

    const wrong = await f.transfer(url, oid, record.resourceId, 0, new Uint8Array([3, 2, 1]));
    expect(wrong.status).toBe(422);
    expect(f.accounting.releaseLfs).not.toHaveBeenCalled();
    const kept = (await f.storage.get<LfsRecord>(`lfs:${oid}`))!;
    expect(kept).toMatchObject({ size: 3, verified: false, discarded: true });
    expect(kept.expiresAt).toBeGreaterThan(urlUntil);
    expect(f.accounting.extendLfs).toHaveBeenCalledWith(repoId, oid, kept.expiresAt);

    // No upload continues or restarts on that reservation, and none is published.
    expect((await f.transfer(url, oid, record.resourceId, 0, bytes)).status).toBe(410);
    for (const transfers of [["basic"], ["beutl-tus"]])
      expect(
        (await f.batch({ operation: "upload", transfers, objects: [{ oid, size: 3 }] })).body
          .objects,
      ).toEqual([{ oid, size: 3, error: { code: 409, message: expect.any(String) } }]);
    expect(
      f.bucket.presignedPut(entry.actions.upload.href, entry.actions.upload.header, bytes),
    ).toBe(200);
    expect((await f.verify(oid, { oid, size: 3 })).status).toBe(410);
    await f.durable.alarm();
    expect(f.accounting.releaseLfs).not.toHaveBeenCalled();

    // After the URL has expired, the sweep deletes what arrived and only then releases it.
    await f.storage.put(`lfs:${oid}`, { ...kept, expiresAt: Date.now() - 1 });
    await f.durable.alarm();
    expect(f.bucket.versions.size).toBe(0);
    expect(f.accounting.releaseLfs).toHaveBeenCalledOnce();
    expect(await f.storage.get(`lfs:${oid}`)).toBeUndefined();
    expect(await f.storage.get("lfsCount")).toBe(0);
  });
  it.each(["discarded", "deleted"])(
    "signs no URL for a reservation that was %s while the batch ran",
    async (ending) => {
      const { storage, bucket, accounting } = fixture();
      const oid = hash(new Uint8Array([1, 2, 3]));
      const response = await handleLfsBatch(
        new Request(`https://beutl.test/api/v3/git/${repoId}.git/info/lfs/objects/batch`, {
          method: "POST",
          body: JSON.stringify({ operation: "upload", objects: [{ oid, size: 3 }] }),
        }),
        bucket as never,
        storage,
        repoId,
        "write",
        accounting as never,
        {
          runForOid: async (_oid, work) => {
            if (ending === "deleted") await storage.delete(`lfs:${oid}`);
            else
              await storage.put(`lfs:${oid}`, {
                ...(await storage.get<LfsRecord>(`lfs:${oid}`))!,
                discarded: true,
              });
            return work();
          },
        },
      );
      expect((await response.json()).objects).toEqual([
        { oid, size: 3, error: { code: 409, message: expect.any(String) } },
      ]);
      expect(bucket.presigned).toEqual([]);
    },
  );
  it("leaves objects over 5 GB to the desktop agent and limits every object to 10,000 parts of 32 MiB", async () => {
    const f = fixture();
    const objects = [
      { oid: "a".repeat(64), size: 5_000_000_000 },
      { oid: "b".repeat(64), size: 5_000_000_001 },
      { oid: "c".repeat(64), size: MAX_LFS_OBJECT_BYTES + 1 },
    ];
    const basic = await f.batch({ operation: "upload", objects });
    expect(basic.body.objects[0].actions.upload.href).toMatch(/^https:\/\/b2\.test\//u);
    expect(basic.body.objects.slice(1)).toEqual([
      {
        ...objects[1],
        error: { code: 422, message: "LFS objects over 5 GB need the Beutl desktop app" },
      },
      { ...objects[2], error: { code: 422, message: "LFS objects are limited to 312.5 GiB" } },
    ]);
    expect(f.accounting.reserveLfs).toHaveBeenCalledOnce();
    // Only the account quota bounds a repository's total; two objects may exceed the old 20 GiB cap.
    const largest = [
      { oid: "1".repeat(64), size: MAX_LFS_OBJECT_BYTES },
      { oid: "2".repeat(64), size: MAX_LFS_OBJECT_BYTES },
    ];
    const agent = await fixture().batch({
      operation: "upload",
      transfers: ["basic", "beutl-tus"],
      objects: largest,
    });
    expect(agent.body.transfer).toBe("beutl-tus");
    for (const [i, entry] of agent.body.objects.entries()) {
      expect(entry.actions.upload.href).toMatch(/\/tus$/u);
      expect(entry.actions.verify.href).toMatch(new RegExp(`${largest[i].oid}/verify$`, "u"));
    }
    // Pushing a commit that references media the desktop already stored needs no transfer.
    await f.storage.put(`lfs:${objects[1].oid}`, {
      size: objects[1].size,
      expiresAt: 0,
      verified: true,
      resourceId: crypto.randomUUID(),
      versionId: "version-1",
      offset: objects[1].size,
      partCount: 1,
    });
    expect((await f.batch({ operation: "upload", objects: [objects[1]] })).body.objects).toEqual([
      objects[1],
    ]);
  });
  it("refuses transfers it cannot serve and never presigns past the reservation", async () => {
    const f = fixture(),
      oid = "d".repeat(64);
    expect(
      (await f.batch({ operation: "upload", transfers: ["tus"], objects: [{ oid, size: 1 }] }))
        .status,
    ).toBe(422);
    expect(f.accounting.reserveLfs).not.toHaveBeenCalled();
    await f.batch({ operation: "upload", objects: [{ oid, size: 1 }] });
    const record = (await f.storage.get<LfsRecord>(`lfs:${oid}`))!;
    await f.storage.put(`lfs:${oid}`, { ...record, expiresAt: Date.now() + 120_000 });
    const [entry] = (await f.batch({ operation: "upload", objects: [{ oid, size: 1 }] })).body
      .objects;
    expect(f.bucket.presigned.at(-1)!.expiresIn).toBeGreaterThanOrEqual(119);
    expect(f.bucket.presigned.at(-1)!.expiresIn).toBeLessThanOrEqual(120);
    expect(Date.parse(entry.actions.upload.expires_at)).toBeLessThanOrEqual(Date.now() + 120_000);
  });
  it("presigns uploads in parallel and returns their actions in request order", async () => {
    const f = fixture(),
      first = { oid: "a".repeat(64), size: 1 },
      second = { oid: "b".repeat(64), size: 2 };
    const presign = vi.spyOn(f.bucket, "presignUpload");
    presign
      .mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(presign).toHaveBeenCalledTimes(2);
        return "https://b2.test/first";
      })
      .mockResolvedValueOnce("https://b2.test/second");
    const { body } = await f.batch({ operation: "upload", objects: [first, second] });
    expect(body.objects).toMatchObject([
      { ...first, actions: { upload: { href: "https://b2.test/first" } } },
      { ...second, actions: { upload: { href: "https://b2.test/second" } } },
    ]);
  });
});

describe("Single-PUT fast path and per-OID media concurrency", () => {
  it("uploads <= 32 MiB tus objects in one checksum-pinned PUT without multipart or DO S3 secrets", async () => {
    const key = vi.fn(async () => "access-key"),
      secret = vi.fn(async () => "secret-key");
    vi.stubEnv("BEUTL_S3_ACCESS_KEY_ID", undefined);
    vi.stubEnv("BEUTL_S3_SECRET_ACCESS_KEY", undefined);
    try {
      const f = fixture({
        BEUTL_S3_ACCESS_KEY_ID: { get: key },
        BEUTL_S3_SECRET_ACCESS_KEY: { get: secret },
      });
      const putStream = vi.fn(
        async (
          objectKey: string,
          body: ReadableStream<Uint8Array>,
          length: number,
          options?: { checksumSha256?: string },
        ) => {
          const data = new Uint8Array(await new Response(body).arrayBuffer());
          expect(data.byteLength).toBe(length);
          if (options?.checksumSha256 && checksum(hash(data)) !== options.checksumSha256) {
            throw new Error("S3 PUT failed: HTTP 400 BadDigest");
          }
          const versionId = `single-${f.bucket.versions.size + 1}`;
          f.bucket.versions.set(versionId, {
            key: objectKey,
            bytes: data,
            size: length,
            checksum: options?.checksumSha256,
          });
          return { versionId };
        },
      );
      (f.bucket as any).putStream = putStream;
      const createMultipart = vi.spyOn(f.bucket, "createMultipartUpload");
      const head = vi.spyOn(f.bucket, "head");
      const bytes = new TextEncoder().encode("small asset uploaded via beutl-tus");
      const oid = hash(bytes);

      const { url, record } = await f.reserve(oid, bytes.length);
      expect(record.uploadId).toBeUndefined();
      // Even when the parallel client sends the initial Beutl-Sha256-State, a full <= 32 MiB object uses single-PUT.
      const response = await f.transfer(
        url,
        oid,
        record.resourceId,
        0,
        bytes,
        stateAfter(bytes, 0),
      );
      expect(response.status).toBe(204);
      expect(response.headers.get("upload-verified")).toBe("true");
      expect(putStream).toHaveBeenCalledOnce();
      expect(createMultipart).not.toHaveBeenCalled();
      expect(f.bucket.completions).toBe(0);
      expect(head).not.toHaveBeenCalled();
      expect(key).not.toHaveBeenCalled();
      expect(secret).not.toHaveBeenCalled();
      expect(f.accounting.commitLfs).toHaveBeenCalledOnce();
      expect(await f.storage.get(`lfs:${oid}`)).toMatchObject({
        verified: true,
        versionId: "single-1",
      });

      // A subsequent verify call returns 200 without touching S3 or secrets.
      expect((await f.verify(oid, { oid, size: bytes.length })).status).toBe(200);
      expect(head).not.toHaveBeenCalled();
      expect(key).not.toHaveBeenCalled();

      // Corrupt bytes rejected by B2 BadDigest still return 422 and release the reservation.
      const badBytes = new Uint8Array([1, 2, 3, 4]),
        badOid = hash(badBytes);
      const bad = await f.reserve(badOid, badBytes.length);
      const mismatch = await f.transfer(
        bad.url,
        badOid,
        bad.record.resourceId,
        0,
        new Uint8Array([4, 3, 2, 1]),
      );
      expect(mismatch.status).toBe(422);
      expect(await mismatch.text()).toBe("LFS SHA-256 mismatch");
      expect(f.accounting.releaseLfs).toHaveBeenCalledWith(repoId, badOid);
      expect(await f.storage.get(`lfs:${badOid}`)).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("processes distinct LFS OIDs concurrently inside the Durable Object while serializing deletion", async () => {
    const f = fixture();
    const firstBytes = new TextEncoder().encode("first"),
      firstOid = hash(firstBytes);
    const secondBytes = new TextEncoder().encode("second"),
      secondOid = hash(secondBytes);
    const { body } = await f.batch({
      operation: "upload",
      objects: [
        { oid: firstOid, size: firstBytes.length },
        { oid: secondOid, size: secondBytes.length },
      ],
    });
    expect(
      f.bucket.presignedPut(
        body.objects[0].actions.upload.href,
        body.objects[0].actions.upload.header,
        firstBytes,
      ),
    ).toBe(200);
    expect(
      f.bucket.presignedPut(
        body.objects[1].actions.upload.href,
        body.objects[1].actions.upload.header,
        secondBytes,
      ),
    ).toBe(200);

    const firstStarted = Promise.withResolvers<void>();
    const releaseFirst = Promise.withResolvers<void>();
    const originalHead = f.bucket.head.bind(f.bucket);
    vi.spyOn(f.bucket, "head").mockImplementation(async (objectKey, versionId, options) => {
      if (objectKey.endsWith(firstOid)) {
        firstStarted.resolve();
        await releaseFirst.promise;
      }
      return originalHead(objectKey, versionId, options);
    });

    const firstVerify = f.verify(firstOid, { oid: firstOid, size: firstBytes.length });
    await firstStarted.promise;

    // While the first OID is waiting on B2/DB, the second OID verifies without being blocked.
    const secondResponse = await f.verify(secondOid, { oid: secondOid, size: secondBytes.length });
    expect(secondResponse.status).toBe(200);
    expect((await f.storage.get<LfsRecord>(`lfs:${secondOid}`))?.verified).toBe(true);

    // Repository cleanup waits for the in-flight first OID and rejects new media calls immediately.
    const cleanupMultipart = vi.spyOn(f.bucket, "cleanupMultipartUploads");
    const cleanup = f.durable.fetch(
      new Request("https://git.internal/internal/git/cleanup", {
        method: "DELETE",
        headers: { "x-beutl-repo-id": repoId, "x-beutl-git-scope": "admin" },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await f.verify(secondOid, { oid: secondOid, size: secondBytes.length })).status).toBe(
      410,
    );
    // Requests targeting the in-flight OID itself also get 410 immediately without joining the draining queue.
    expect((await f.verify(firstOid, { oid: firstOid, size: firstBytes.length })).status).toBe(410);
    expect(cleanupMultipart).not.toHaveBeenCalled();

    releaseFirst.resolve();
    expect((await firstVerify).status).toBe(200);
    expect((await cleanup).status).toBe(202);
    expect(cleanupMultipart).toHaveBeenCalledOnce();
  });

  it("re-reads LFS records under their OID queue during alarm maintenance and avoids double count decrements", async () => {
    const f = fixture();
    const expiredBytes = new TextEncoder().encode("expired"),
      expiredOid = hash(expiredBytes);
    const racingBytes = new TextEncoder().encode("racing"),
      racingOid = hash(racingBytes);
    const { body } = await f.batch({
      operation: "upload",
      objects: [
        { oid: expiredOid, size: expiredBytes.length },
        { oid: racingOid, size: racingBytes.length },
      ],
    });
    expect(
      f.bucket.presignedPut(
        body.objects[1].actions.upload.href,
        body.objects[1].actions.upload.header,
        racingBytes,
      ),
    ).toBe(200);
    // Order expiredOid before racingOid in storage listing by forcing both to appear expired in the initial snapshot.
    const firstKey = expiredOid < racingOid ? expiredOid : racingOid;
    const secondKey = expiredOid < racingOid ? racingOid : expiredOid;
    const firstRecord = (await f.storage.get<LfsRecord>(`lfs:${firstKey}`))!;
    const secondRecord = (await f.storage.get<LfsRecord>(`lfs:${secondKey}`))!;
    await f.storage.put(`lfs:${firstKey}`, { ...firstRecord, expiresAt: 0 });
    await f.storage.put(`lfs:${secondKey}`, { ...secondRecord, expiresAt: 0 });

    // While alarm awaits B2 deletion of the first expired record, the second record verifies.
    const firstDeleteStarted = Promise.withResolvers<void>();
    const releaseFirstDelete = Promise.withResolvers<void>();
    const originalDelete = f.bucket.delete.bind(f.bucket);
    vi.spyOn(f.bucket, "delete").mockImplementation(async (key) => {
      if (key.endsWith(firstKey)) {
        firstDeleteStarted.resolve();
        await releaseFirstDelete.promise;
      }
      return originalDelete(key);
    });
    // Ensure the second OID is the one that verifies during the alarm sweep.
    const verifyOid = secondKey;
    const verifyBytes = verifyOid === racingOid ? racingBytes : expiredBytes;
    if (verifyOid === expiredOid) {
      expect(
        f.bucket.presignedPut(
          body.objects[0].actions.upload.href,
          body.objects[0].actions.upload.header,
          expiredBytes,
        ),
      ).toBe(200);
    }

    const sweep = f.durable.alarm();
    await firstDeleteStarted.promise;
    // Renew expiry and verify the second record before the alarm reaches it.
    await f.storage.put(`lfs:${verifyOid}`, {
      ...(await f.storage.get<LfsRecord>(`lfs:${verifyOid}`))!,
      expiresAt: Date.now() + 60_000,
    });
    expect((await f.verify(verifyOid, { oid: verifyOid, size: verifyBytes.length })).status).toBe(
      200,
    );
    releaseFirstDelete.resolve();
    await sweep;

    // The verified record must survive the alarm sweep intact, and lfsCount must decrement only once.
    expect(await f.storage.get<LfsRecord>(`lfs:${firstKey}`)).toBeUndefined();
    expect(await f.storage.get<LfsRecord>(`lfs:${verifyOid}`)).toMatchObject({ verified: true });
    expect(await f.storage.get<number>("lfsCount")).toBe(1);

    // A second admin cleanup of the already-deleted OID must not decrement lfsCount again.
    const admin = await f.durable.fetch(
      new Request(`https://git.internal/internal/git/lfs-cleanup/${firstKey}`, {
        method: "POST",
        headers: { "x-beutl-repo-id": repoId, "x-beutl-git-scope": "admin" },
      }),
    );
    expect(admin.status).toBe(204);
    expect(await f.storage.get<number>("lfsCount")).toBe(1);
  });
});
