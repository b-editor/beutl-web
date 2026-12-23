import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  claimStorageCleanupForDeletion,
  finalizeStorageCleanup,
  registerStorageCleanup,
  StorageCleanupBusyError,
  setDbProvider,
} from "@beutl/db";
import {
  isTerminalMultipartAbortError,
  reconcileStorageCleanups,
  setR2BucketProvider,
} from "@beutl/api";
import { createInMemoryPrisma } from "../stubs/in-memory-prisma";

describe("storage object cleanup", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("recognizes only the documented NoSuchUpload terminal shape", () => {
    expect(isTerminalMultipartAbortError({ code: "NoSuchUpload", status: 404 })).toBe(true);
    expect(isTerminalMultipartAbortError(new Error("R2 multipart error (10024)"))).toBe(true);
    expect(isTerminalMultipartAbortError({ code: "NoSuchBucket", status: 404 })).toBe(false);
    expect(
      isTerminalMultipartAbortError(new Error("cannot abort upload: service unavailable")),
    ).toBe(false);
  });

  it("does not overwrite an active lease while a write registers", async () => {
    const now = new Date();
    const db = {
      storageObjectCleanup: {
        findFirst: async () => ({
          objectKey: "objects/file-3",
          leaseToken: "active-token",
          notBefore: new Date(now.getTime() + 60_000),
        }),
      },
    } as never;
    setDbProvider(async () => db);
    await expect(
      registerStorageCleanup({
        objectKey: "objects/file-3",
        notBefore: now,
      }),
    ).rejects.toBeInstanceOf(StorageCleanupBusyError);
  });

  it("does not let a writer take over an expired cleaner lease", async () => {
    const now = new Date("2026-08-25T02:00:00.000Z");
    const row = {
      objectKey: "objects/file-expired",
      leaseToken: "expired-cleaner",
      notBefore: new Date(now.getTime() - 1),
      state: "cleanup",
    };
    const db = {
      $transaction: async <T>(callback: (tx: typeof db) => Promise<T>) => await callback(db),
      file: { findFirst: async () => null },
      storageUpload: {
        findFirst: async () => null,
        deleteMany: async () => ({ count: 0 }),
      },
      storageMultipartCleanup: { findFirst: async () => null },
      storageObjectCleanup: {
        findFirst: async () => row,
        updateMany: async ({
          where,
          data,
        }: {
          where: {
            objectKey: string;
            state?: string;
            notBefore?: Date;
            leaseToken: string | null;
          };
          data: { state?: string; notBefore?: Date; leaseToken?: string | null };
        }) => {
          if (!where.state) {
            if (where.objectKey !== row.objectKey || row.leaseToken !== where.leaseToken) {
              return { count: 0 };
            }
            Object.assign(row, data);
            return { count: 1 };
          }
          if (
            where.objectKey !== row.objectKey ||
            where.state !== row.state ||
            where.notBefore!.getTime() !== row.notBefore.getTime() ||
            where.leaseToken !== row.leaseToken
          )
            return { count: 0 };
          row.state = data.state;
          row.notBefore = data.notBefore;
          row.leaseToken = data.leaseToken;
          return { count: 1 };
        },
        create: async ({ data }: { data: typeof row }) => {
          Object.assign(row, data);
          return row;
        },
      },
    } as never;
    setDbProvider(async () => db);

    await expect(
      registerStorageCleanup({
        objectKey: row.objectKey,
        notBefore: now,
      }),
    ).rejects.toBeInstanceOf(StorageCleanupBusyError);

    const claimed = await claimStorageCleanupForDeletion({
      objectKey: row.objectKey,
      state: row.state,
      notBefore: row.notBefore,
      now,
      leaseToken: row.leaseToken,
    });
    expect(claimed.claimed).toBe(true);
    expect(row.leaseToken).not.toBe("expired-cleaner");

    row.leaseToken = null as never;
    await expect(
      registerStorageCleanup({
        objectKey: row.objectKey,
        notBefore: now,
      }),
    ).resolves.toBe(row);
  });

  it("does not finalize a row whose claim token changed", async () => {
    const db = {
      $transaction: async <T>(callback: (tx: typeof db) => Promise<T>) => await callback(db),
      file: { findFirst: async () => null },
      storageUpload: {
        findFirst: async () => null,
        deleteMany: async () => ({ count: 0 }),
      },
      storageMultipartCleanup: { findFirst: async () => null },
      storageObjectCleanup: {
        deleteMany: async ({ where }: { where: { leaseToken?: string } }) => ({
          count: where.leaseToken === "active-token" ? 1 : 0,
        }),
      },
    } as never;
    setDbProvider(async () => db);
    await expect(
      finalizeStorageCleanup({
        objectKey: "objects/file-4",
        leaseToken: "stale-token",
      }),
    ).resolves.toBe(false);
  });

  it("deletes an object without touching multipart handles", async () => {
    const now = new Date("2026-08-25T00:00:00.000Z");
    const row = {
      objectKey: "objects/file-1",
      leaseToken: null as string | null,
      state: "cleanup",
      notBefore: now,
    };
    const deleted: string[] = [];
    const db = {
      $transaction: async <T>(callback: (tx: typeof db) => Promise<T>) => await callback(db),
      file: { findFirst: async () => null },
      storageUpload: {
        findFirst: async () => null,
        deleteMany: async () => ({ count: 0 }),
      },
      storageMultipartCleanup: { findFirst: async () => null },
      storageObjectCleanup: {
        findMany: async ({ where }: { where: { notBefore: { lte: Date } } }) =>
          row.objectKey && row.notBefore <= where.notBefore.lte ? [row] : [],
        updateMany: async ({
          where,
          data,
        }: {
          where: { objectKey: string; state: string; notBefore: Date; leaseToken: string | null };
          data: { state: string; notBefore: Date; leaseToken: string };
        }) => {
          if (
            row.objectKey !== where.objectKey ||
            row.state !== where.state ||
            row.notBefore.getTime() !== where.notBefore.getTime() ||
            row.leaseToken !== where.leaseToken
          )
            return { count: 0 };
          row.state = data.state;
          row.notBefore = data.notBefore;
          row.leaseToken = data.leaseToken;
          return { count: 1 };
        },
        findFirst: async () => row,
        deleteMany: async () => {
          row.objectKey = "";
          return { count: 1 };
        },
      },
    } as never;
    setDbProvider(async () => db);
    setR2BucketProvider(() => ({
      delete: async (key: string) => {
        deleted.push(key);
      },
      resumeMultipartUpload: vi.fn(() => {
        throw new Error("Object cleanup must not inspect multipart handles");
      }),
    }));

    await expect(reconcileStorageCleanups(now)).resolves.toMatchObject({
      inspected: 1,
      deleted: 1,
      errors: 0,
    });
    expect(deleted).toEqual(["objects/file-1"]);
    expect(row.objectKey).toBe("");
  });

  it("keeps an object that a live File owns and drops the row", async () => {
    const now = new Date("2026-09-24T08:00:00.000Z");
    const memory = createInMemoryPrisma();
    const objectKey = "objects/shared";
    const deleteObject = vi.fn(async () => undefined);
    setDbProvider(async () => memory.prisma as never);
    setR2BucketProvider(() => ({ delete: deleteObject }) as never);
    memory.state.files.set("live-file", {
      id: "live-file",
      userId: "u",
      objectKey,
      name: "shared.mp4",
      size: 1,
      mimeType: "video/mp4",
      visibility: "PRIVATE",
      sha256: null,
      createdAt: now,
      updatedAt: now,
    });
    await memory.prisma.storageObjectCleanup.create({
      data: { objectKey, state: "cleanup", notBefore: now },
    } as never);

    await expect(reconcileStorageCleanups(now)).resolves.toEqual({
      inspected: 1,
      deleted: 0,
      errors: 0,
    });
    expect(deleteObject).not.toHaveBeenCalled();
    expect(memory.state.storageObjectCleanups.has(objectKey)).toBe(false);
    expect(memory.state.files.has("live-file")).toBe(true);
  });

  it("allows only one claimant for an identical cleanup snapshot", async () => {
    const now = new Date("2026-08-25T01:00:00.000Z");
    const row = {
      objectKey: "objects/file-2",
      leaseToken: null as string | null,
      state: "cleanup",
      notBefore: now,
    };
    const db = {
      $transaction: async <T>(callback: (tx: typeof db) => Promise<T>) => await callback(db),
      file: { findFirst: async () => null },
      storageUpload: {
        findFirst: async () => null,
        deleteMany: async () => ({ count: 0 }),
      },
      storageMultipartCleanup: { findFirst: async () => null },
      storageObjectCleanup: {
        updateMany: async ({
          where,
          data,
        }: {
          where: { objectKey: string; state: string; notBefore: Date; leaseToken: string | null };
          data: { state: string; notBefore: Date; leaseToken: string };
        }) => {
          if (
            row.objectKey !== where.objectKey ||
            row.state !== where.state ||
            row.notBefore.getTime() !== where.notBefore.getTime() ||
            row.leaseToken !== where.leaseToken
          )
            return { count: 0 };
          row.state = data.state;
          row.notBefore = data.notBefore;
          row.leaseToken = data.leaseToken;
          return { count: 1 };
        },
        findFirst: async () => row,
      },
    } as never;
    setDbProvider(async () => db);

    const [first, second] = await Promise.all([
      claimStorageCleanupForDeletion({
        objectKey: row.objectKey,
        state: row.state,
        notBefore: now,
        now,
      }),
      claimStorageCleanupForDeletion({
        objectKey: row.objectKey,
        state: row.state,
        notBefore: now,
        now,
      }),
    ]);
    expect([first.claimed, second.claimed].filter(Boolean)).toHaveLength(1);
    // The claim leases the row for five minutes.
    expect(row.notBefore).toEqual(new Date(now.getTime() + 5 * 60_000));
  });
});
