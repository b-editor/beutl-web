import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { setDbProvider } from "@beutl/db";
import { createRateLimitCounters } from "../stubs/rate-limit-counters";

const auth = vi.hoisted(() => ({ getUserId: vi.fn() }));
vi.mock("../../packages/api/src/api/auth", () => auth);

import { setR2BucketProvider } from "../../packages/api/src/storage/r2-provider";
import files from "../../packages/api/src/remote/files";

const MIB = 1024 * 1024;
const put = vi.fn(async () => undefined);
let counters: ReturnType<typeof createRateLimitCounters>;

// The declared length decides what an upload costs, so the body can stay small.
const upload = (index: number, declaredBytes: number) =>
  files.request(`/${index.toString(16).padStart(32, "0")}`, {
    method: "PUT",
    headers: { "content-length": String(declaredBytes) },
    body: "ciphertext",
  });

beforeEach(() => {
  vi.clearAllMocks();
  auth.getUserId.mockResolvedValue("user-1");
  counters = createRateLimitCounters();
  const prisma = {
    authEmailRateLimit: counters.authEmailRateLimit,
    $transaction: async (work: (tx: unknown) => unknown) => work(prisma),
  };
  setDbProvider(async () => prisma as never);
  setR2BucketProvider(() => ({ put }));
});

describe("remote file transfer uploads", () => {
  it("stops an account at 10 GiB a day before it stores anything more", async () => {
    for (let index = 0; index < 160; index++)
      expect((await upload(index, 64 * MIB)).status).toBe(204);

    const refused = await upload(160, 10);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(put).toHaveBeenCalledTimes(160);

    auth.getUserId.mockResolvedValue("user-2");
    expect((await upload(161, 64 * MIB)).status).toBe(204);
  });

  it("does not count an upload it turns away for its size or ID", async () => {
    expect((await upload(0, 100 * MIB + 1)).status).toBe(413);
    expect((await files.request("/not-an-id", { method: "PUT", body: "x" })).status).toBe(400);
    expect(counters.rows.size).toBe(0);
    expect(put).not.toHaveBeenCalled();
  });
});
