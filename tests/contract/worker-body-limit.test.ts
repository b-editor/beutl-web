import { describe, expect, it, vi } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { fetchWithBodyLimit } from "@beutl/api/worker-body-limit";
import { refuseOversizedAiUpload } from "../../apps/web/src/lib/ai-upload-guard";
import {
  aiScreenUploadLimit,
  MAX_AUTH_REQUEST_BODY_BYTES,
  MAX_INTERNAL_STORAGE_START_BODY_BYTES,
  MAX_STRIPE_WEBHOOK_BODY_BYTES,
  STORAGE_UPLOAD_PART_BYTES,
} from "@beutl/core";

const next = vi.hoisted(() =>
  vi.fn(async (request: Request) => {
    await request.arrayBuffer();
    return new Response("ok");
  }),
);
vi.mock("vinext/server/fetch-handler", () => ({
  default: { fetch: next },
  DOQueueHandler: class {},
  DOShardedTagCache: class {},
  BucketCachePurge: class {},
}));
import admin from "../../apps/admin/worker.js";

describe("Admin Worker body admission", () => {
  it("deploys the guarded entrypoint", () => {
    const config = readFileSync(
      new URL("../../apps/admin/wrangler.jsonc", import.meta.url),
      "utf8",
    );
    expect(config).toContain('"main": "worker.js"');
  });

  it.each(["/ja/admin/users", "/api/auth/sign-in/magic-link", "/ja/dashboard/developer/packages"])(
    "refuses declared oversized input before OpenNext: %s",
    async (path) => {
      next.mockClear();
      await expectFileTooLarge(
        await admin.fetch(
          new Request(`https://admin.example.test${path}`, {
            method: "POST",
            headers: { "content-length": String(8 * 1024 * 1024) },
            body: "x",
          }),
          {},
          {},
        ),
      );
      expect(next).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, "1"])("bounds the actual bytes with Content-Length %s", async (length) => {
    await expectFileTooLarge(
      await admin.fetch(
        new Request("https://admin.example.test/ja/admin/users", {
          method: "POST",
          headers: length ? { "content-length": length } : {},
          body: chunked(1024 * 1024 + 1),
          duplex: "half",
        } as RequestInit & { duplex: "half" }),
        {},
        {},
      ),
    );
  });

  it("preserves ordinary form submissions", async () => {
    const response = await admin.fetch(
      new Request("https://admin.example.test/ja/admin/users", {
        method: "POST",
        body: new URLSearchParams({ userId: "test" }),
      }),
      {},
      {},
    );
    expect(response.status).toBe(200);
  });

  it("resolves Admin account secrets before invoking OpenNext", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "old");
    try {
      const get = vi.fn(async () => "admin-store-secret");
      await admin.fetch(
        new Request("https://admin.example.test/api/auth/session"),
        { BETTER_AUTH_SECRET: { get } },
        {},
      );
      expect(next.mock.calls.at(-1)![1].BETTER_AUTH_SECRET).toBe("admin-store-secret");
      expect(process.env.BETTER_AUTH_SECRET).toBe("admin-store-secret");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

function chunked(size: number): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(size));
      controller.close();
    },
  });
}

async function expectFileTooLarge(response: Response): Promise<void> {
  expect(response.status).toBe(413);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
  expect(await response.json()).toEqual({
    error_code: "fileIsTooLarge",
    message: expect.any(String),
    documentation_url: null,
  });
}

describe("OpenNext outer body limit", () => {
  it.each([true, false])(
    "passes a small AI Server Action through middleware (declared length: %s)",
    async (declared) => {
      const response = await fetchWithBodyLimit(
        new Request("https://beutl.beditor.net/ja/dashboard/ai/generate", {
          method: "POST",
          headers: declared ? { "content-length": "2" } : {},
          body: chunked(2),
          duplex: "half",
        } as RequestInit & { duplex: "half" }),
        {},
        {},
        async (request) => {
          expect(request.headers.get("content-length")).toBeNull();
          const rejection = refuseOversizedAiUpload({
            method: request.method,
            nextUrl: new URL(request.url),
            headers: request.headers,
          } as Parameters<typeof refuseOversizedAiUpload>[0]);
          if (rejection) return rejection;
          expect((await request.arrayBuffer()).byteLength).toBe(2);
          return new Response("action reached");
        },
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("action reached");
    },
  );

  it.each([true, false])(
    "still rejects oversized AI bytes after middleware (forged length: %s)",
    async (forged) => {
      const url = "https://beutl.beditor.net/ja/dashboard/ai/edit";
      const response = await fetchWithBodyLimit(
        new Request(url, {
          method: "POST",
          headers: forged ? { "content-length": "2" } : {},
          body: chunked(aiScreenUploadLimit(new URL(url).pathname)! + 1),
          duplex: "half",
        } as RequestInit & { duplex: "half" }),
        {},
        {},
        async (request) => {
          const rejection = refuseOversizedAiUpload({
            method: request.method,
            nextUrl: new URL(request.url),
            headers: request.headers,
          } as Parameters<typeof refuseOversizedAiUpload>[0]);
          if (rejection) return rejection;
          await request.arrayBuffer();
          return new Response("unexpected");
        },
      );
      await expectFileTooLarge(response);
    },
  );

  it("maps a generated handler buffer rejection to 413", async () => {
    const response = await fetchWithBodyLimit(
      new Request("https://beutl.beditor.net/ja/dashboard", {
        method: "POST",
        body: chunked(150 * 1024 * 1024),
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
      {},
      {},
      async (request) => {
        await request.arrayBuffer();
        return new Response("unexpected", { status: 200 });
      },
    );
    await expectFileTooLarge(response);
  });

  it("passes a valid chunked request downstream", async () => {
    let seen = 0;
    const response = await fetchWithBodyLimit(
      new Request("https://beutl.beditor.net/ja/dashboard", {
        method: "POST",
        body: chunked(1024),
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
      {},
      {},
      async (request) => {
        seen = (await request.arrayBuffer()).byteLength;
        return new Response("ok", { status: 200 });
      },
    );
    expect(response.status).toBe(200);
    expect(seen).toBe(1024);
  });

  it("rejects a declared oversized body before downstream", async () => {
    let called = false;
    const response = await fetchWithBodyLimit(
      new Request("https://beutl.beditor.net/ja/dashboard", {
        method: "POST",
        headers: { "content-length": String(150 * 1024 * 1024) },
        body: "x",
      }),
      {},
      {},
      async () => {
        called = true;
        return new Response("unexpected", { status: 200 });
      },
    );
    await expectFileTooLarge(response);
    expect(called).toBe(false);
  });

  it("ignores a forged low Content-Length while downstream consumes the body", async () => {
    const response = await fetchWithBodyLimit(
      new Request("https://beutl.beditor.net/api/v3/unknown", {
        method: "POST",
        headers: { "content-length": "1" },
        body: chunked(150 * 1024 * 1024),
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
      {},
      {},
      async (request) => {
        await request.arrayBuffer();
        return new Response("unexpected", { status: 200 });
      },
    );
    await expectFileTooLarge(response);
  });

  it.each([
    ["auth", "POST", "/api/auth/sign-in/email", MAX_AUTH_REQUEST_BODY_BYTES],
    ["Stripe webhook", "POST", "/api/stripe/webhook", MAX_STRIPE_WEBHOOK_BODY_BYTES],
    [
      "storage control",
      "POST",
      "/api/internal/storage/uploads",
      MAX_INTERNAL_STORAGE_START_BODY_BYTES,
    ],
  ])(
    "rejects declared oversized %s bodies before OpenNext",
    async (_name, method, pathname, limit) => {
      let called = false;
      const response = await fetchWithBodyLimit(
        new Request(`https://beutl.beditor.net${pathname}`, {
          method,
          headers: {
            "content-type": "application/json",
            "content-length": String(limit + 1),
          },
          body: "x",
        }),
        {},
        {},
        async () => {
          called = true;
          return new Response("unexpected");
        },
      );
      await expectFileTooLarge(response);
      expect(called).toBe(false);
    },
  );

  it("preserves a validated Content-Length and wraps in FixedLengthStream for storage part uploads", async () => {
    const actualLength = 1024;
    const lengths: number[] = [];
    class FakeFixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
      constructor(expectedLength: number) {
        super();
        lengths.push(expectedLength);
      }
    }
    vi.stubGlobal("FixedLengthStream", FakeFixedLengthStream);
    try {
      const response = await fetchWithBodyLimit(
        new Request("https://beutl.beditor.net/api/internal/storage/uploads/upload-1/parts/1", {
          method: "PUT",
          headers: {
            "content-type": "application/octet-stream",
            "content-length": String(actualLength),
          },
          body: chunked(actualLength),
          duplex: "half",
        } as RequestInit & { duplex: "half" }),
        {},
        {},
        async (request) => {
          expect(Number(request.headers.get("content-length"))).toBe(actualLength);
          const body = await request.arrayBuffer();
          expect(body.byteLength).toBe(actualLength);
          expect(body.byteLength).toBeLessThanOrEqual(STORAGE_UPLOAD_PART_BYTES);
          return new Response("ok");
        },
      );
      expect(response.status).toBe(200);
      expect(lengths).toEqual([actualLength]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects a storage part whose stream exceeds its declared Content-Length", async () => {
    const response = await fetchWithBodyLimit(
      new Request("https://beutl.beditor.net/api/internal/storage/uploads/upload-1/parts/1", {
        method: "PUT",
        headers: {
          "content-type": "application/octet-stream",
          "content-length": "16",
        },
        body: chunked(32),
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
      {},
      {},
      async (request) => {
        await request.arrayBuffer();
        return new Response("unexpected");
      },
    );
    await expectFileTooLarge(response);
  });

  it("does not drain an unconsumed body just to change an early response", async () => {
    let reads = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads++;
        controller.enqueue(new Uint8Array(150 * 1024 * 1024));
        controller.close();
      },
    });
    const response = await fetchWithBodyLimit(
      new Request("https://beutl.beditor.net/api/v3/unknown", {
        method: "POST",
        body,
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
      {},
      {},
      async () => new Response(null, { status: 401 }),
    );
    expect(response.status).toBe(401);
    expect(reads).toBeLessThanOrEqual(1);
  });

  it("propagates an unrelated downstream failure", async () => {
    const failure = new Error("downstream failed");
    await expect(
      fetchWithBodyLimit(
        new Request("https://beutl.beditor.net/ja/dashboard", {
          method: "POST",
          body: chunked(1024),
          duplex: "half",
        } as RequestInit & { duplex: "half" }),
        {},
        {},
        async () => {
          throw failure;
        },
      ),
    ).rejects.toBe(failure);
  });
});
