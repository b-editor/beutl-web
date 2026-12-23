import { describe, expect, it, afterEach, vi } from "vite-plus/test";
import worker, { requestBodyLimitForWorker, type Env } from "../../packages/api/src/runtime";
import { MAX_API_JSON_REQUEST_BYTES } from "@beutl/core";
import { resolveWorkerSecrets } from "../../packages/api/src/worker-secrets";

// The Web entrypoint invokes this runtime before OpenNext. Copy string bindings
// for legacy JWT helpers while keeping database/storage providers scoped.
// Use the DB-free v2 sign-in redirect to verify the real API path.

const originalEnv = { ...process.env };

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

describe("embedded API env → process.env コピー", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    for (const [key, value] of Object.entries(originalEnv)) {
      process.env[key] = value;
    }
  });

  it("文字列バインディング (vars/secrets) を process.env にコピーする", async () => {
    const env = {
      BEUTL_DATABASE_HYPERDRIVE: { connectionString: "postgres://test" },
      JWT_SECRET: "test-secret",
      JWT_ISSUER: "https://beutl.beditor.net",
      JWT_AUDIENCE: "beutl",
      PUBLIC_ORIGIN: "https://beutl.beditor.net",
    } satisfies Env;

    const res = await worker.fetch(
      new Request("https://beutl.beditor.net/api/v2/identity/signInWith?provider=github", {
        headers: { host: "beutl.beditor.net" },
      }),
      env as any,
    );

    expect(res.status).toBe(307);
    expect(process.env.JWT_SECRET).toBe("test-secret");
    expect(process.env.JWT_ISSUER).toBe("https://beutl.beditor.net");
    expect(process.env.JWT_AUDIENCE).toBe("beutl");
    expect(process.env.PUBLIC_ORIGIN).toBe("https://beutl.beditor.net");
  });

  it("非文字列バインディング (Hyperdrive) は process.env にコピーしない", async () => {
    const env = {
      BEUTL_DATABASE_HYPERDRIVE: { connectionString: "postgres://test" },
    };

    await worker.fetch(
      new Request("https://beutl.beditor.net/api/v2/identity/signInWith?provider=github", {
        headers: { host: "beutl.beditor.net" },
      }),
      env as any,
    );

    expect(process.env.BEUTL_DATABASE_HYPERDRIVE).toBeUndefined();
  });

  it("resolves account secrets before the API reads its environment", async () => {
    const get = vi.fn(async () => "store-jwt-secret");
    const bucket = { get: vi.fn(), put: vi.fn() };
    const bindings = {
      BEUTL_DATABASE_HYPERDRIVE: { connectionString: "postgres://test" },
      BEUTL_R2_BUCKET: bucket,
      JWT_SECRET: { get },
    };
    const response = await worker.fetch(
      new Request("https://beutl.beditor.net/api/v2/identity/signInWith?provider=github"),
      bindings,
    );
    expect(response.status).toBe(307);
    expect(process.env.JWT_SECRET).toBe("store-jwt-secret");
    expect(get).toHaveBeenCalledOnce();
    expect(bucket.get).not.toHaveBeenCalled();
    expect(bindings.JWT_SECRET).toEqual({ get });
  });

  it("refreshes rotated secrets without mutating the platform bindings", async () => {
    const get = vi.fn().mockResolvedValueOnce("first").mockResolvedValueOnce("rotated");
    const bindings = { JWT_SECRET: { get } };
    const first = await resolveWorkerSecrets(bindings);
    const second = await resolveWorkerSecrets(bindings);
    expect(first.JWT_SECRET).toBe("first");
    expect(second.JWT_SECRET).toBe("rotated");
    expect(process.env.JWT_SECRET).toBe("rotated");
    expect(bindings.JWT_SECRET.get).toBe(get);
  });

  it("preserves a frozen string environment for local development", async () => {
    const bindings = Object.freeze({ JWT_SECRET: "local-string-secret" });
    expect(await resolveWorkerSecrets(bindings)).toBe(bindings);
    expect(process.env.JWT_SECRET).toBe("local-string-secret");
  });

  it("fails without exposing provider errors or partially updating secrets, then retries", async () => {
    vi.useFakeTimers();
    process.env.JWT_SECRET = "old-jwt";
    process.env.STRIPE_SECRET_KEY = "old-stripe";
    const get = vi.fn().mockRejectedValue(new Error("provider included sensitive-value"));
    const bindings = { JWT_SECRET: { get: async () => "new-jwt" }, STRIPE_SECRET_KEY: { get } };
    const failure = expect(resolveWorkerSecrets(bindings)).rejects.toThrow(
      /^Unable to resolve Secrets Store binding STRIPE_SECRET_KEY$/u,
    );
    await vi.runAllTimersAsync();
    await failure;
    expect(get).toHaveBeenCalledTimes(3);
    expect(process.env.JWT_SECRET).toBe("old-jwt");
    expect(process.env.STRIPE_SECRET_KEY).toBe("old-stripe");
    get.mockResolvedValue("new-stripe");
    await resolveWorkerSecrets(bindings);
    expect(process.env.JWT_SECRET).toBe("new-jwt");
    expect(process.env.STRIPE_SECRET_KEY).toBe("new-stripe");
  });

  it("retries a rejected read without re-reading successful bindings or publishing partial secrets", async () => {
    vi.useFakeTimers();
    process.env.JWT_SECRET = "old-jwt";
    const jwt = vi.fn(async () => "new-jwt");
    const stripe = vi
      .fn()
      .mockRejectedValueOnce(new Error("Network connection lost."))
      .mockResolvedValueOnce("new-stripe");
    const result = resolveWorkerSecrets({
      JWT_SECRET: { get: jwt },
      STRIPE_SECRET_KEY: { get: stripe },
    });
    const resolved = expect(result).resolves.toMatchObject({
      JWT_SECRET: "new-jwt",
      STRIPE_SECRET_KEY: "new-stripe",
    });
    void resolved.catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(process.env.JWT_SECRET).toBe("old-jwt");
    await vi.runAllTimersAsync();
    await resolved;
    expect(jwt).toHaveBeenCalledOnce();
    expect(stripe).toHaveBeenCalledTimes(2);
  });

  it.each(["", undefined, null, {}])(
    "rejects an invalid Secrets Store value: %j",
    async (value) => {
      await expect(
        resolveWorkerSecrets({ JWT_SECRET: { get: async () => value } }),
      ).rejects.toThrow("Unable to resolve Secrets Store binding JWT_SECRET");
    },
  );

  it("does not share in-flight I/O between concurrent requests", async () => {
    const gates = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
    const get = vi
      .fn()
      .mockImplementationOnce(() => gates[0].promise)
      .mockImplementationOnce(() => gates[1].promise);
    const bindings = { JWT_SECRET: { get } };
    const first = resolveWorkerSecrets(bindings);
    const second = resolveWorkerSecrets(bindings);
    expect(get).toHaveBeenCalledTimes(2);
    gates[0].resolve("first-request");
    gates[1].resolve("second-request");
    expect((await first).JWT_SECRET).toBe("first-request");
    expect((await second).JWT_SECRET).toBe("second-request");
  });
});

describe("worker request body route limits", () => {
  it("keeps the JSON routes small", () => {
    for (const pathname of [
      "/api/v1/account/createAuthUri",
      "/api/v1/account/refresh",
      "/api/v1/account/code2jwt",
      "/api/v3/account/library",
      "/api/v3/user/ai-availability",
      "/api/v3/unknown",
    ]) {
      expect(requestBodyLimitForWorker("POST", pathname)).toBe(MAX_API_JSON_REQUEST_BYTES);
    }
  });

  it("maps a chunked createAuthUri body over the cap to 413", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            `{"continue_uri":"https://beutl.beditor.net/?x=${"a".repeat(40_000)}"}`,
          ),
        );
        controller.close();
      },
    });
    const env = {
      BEUTL_DATABASE_HYPERDRIVE: { connectionString: "postgres://test" },
    } satisfies Env;

    const response = await worker.fetch(
      new Request("https://beutl.beditor.net/api/v1/account/createAuthUri", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
      env,
    );

    await expectFileTooLarge(response);
  });

  it.each(["-1", "1.5", "not-a-number"])(
    "rejects invalid declared Content-Length %s at the standalone boundary",
    async (contentLength) => {
      const response = await worker.fetch(
        new Request("https://beutl.beditor.net/api/v1/account/createAuthUri", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "content-length": contentLength,
          },
          body: "{}",
        }),
        {
          BEUTL_DATABASE_HYPERDRIVE: { connectionString: "postgres://test" },
        } satisfies Env,
      );
      await expectFileTooLarge(response);
    },
  );

  it("ignores a forged low Content-Length while API downstream consumes the body", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            `{"continue_uri":"https://beutl.beditor.net/?x=${"a".repeat(40_000)}"}`,
          ),
        );
        controller.close();
      },
    });
    const response = await worker.fetch(
      new Request("https://beutl.beditor.net/api/v1/account/createAuthUri", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": "1",
        },
        body,
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
      { BEUTL_DATABASE_HYPERDRIVE: { connectionString: "postgres://test" } } as Env,
    );
    await expectFileTooLarge(response);
  });

  it("keeps an early unauthenticated response without draining a chunked body", async () => {
    let reads = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads++;
        controller.enqueue(new Uint8Array(40_000));
        controller.close();
      },
    });
    const response = await worker.fetch(
      new Request("https://beutl.beditor.net/api/v3/storage/uploads", {
        method: "POST",
        body,
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
      { BEUTL_DATABASE_HYPERDRIVE: { connectionString: "postgres://test" } } as Env,
    );
    expect(response.status).toBe(401);
    expect(reads).toBeLessThanOrEqual(1);
  });
});
