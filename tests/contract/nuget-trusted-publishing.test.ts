import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createHash } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { sign } from "hono/jwt";
import { parseNugetTrustedWorkflow } from "@beutl/core";
import { setDbProvider } from "@beutl/db";
import app from "../../packages/api/src/nuget/app";

const origin = "https://nuget.example";
const issuer = "https://token.actions.githubusercontent.com";
const DAY = 86400000;

let signingKey: JsonWebKey & { alg: string; kid: string };
let foreignKey: typeof signingKey;
let jwks: JsonWebKey[];
const keyPair = async (kid: string) => {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const [privateKey, publicKey] = await Promise.all(
    [pair.privateKey, pair.publicKey].map((key) => crypto.subtle.exportKey("jwk", key)),
  );
  return [
    { ...privateKey, alg: "RS256", kid },
    { ...publicKey, alg: "RS256", kid, use: "sig" },
  ] as const;
};

type Publisher = {
  id: string;
  userId: string;
  repositoryOwner: string;
  repository: string;
  workflow: string;
  environment: string | null;
  packageIds: string[];
  repositoryOwnerId: string | null;
  repositoryId: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
};
type Key = {
  userId: string;
  tokenHash: string;
  canPush: boolean;
  expiresAt: Date;
  oidcTokenId: string;
  revokedAt: null;
};
let publisher: Publisher;
let others: Publisher[];
let keys: Key[];
let requests: number;
const db = {
  $transaction: async (work: (tx: unknown) => unknown) => work(db),
  nugetTrustedPublisher: {
    findMany: vi.fn(async ({ where }) =>
      where.user.Profile.userName.equals.toLowerCase() === "owner\\_name"
        ? [publisher, ...others]
        : [],
    ),
    findUnique: vi.fn(
      async ({ where }) => [publisher, ...others].find(({ id }) => id === where.id) ?? null,
    ),
    update: vi.fn(async ({ data }) => Object.assign(publisher, data)),
  },
  nugetToken: {
    deleteMany: vi.fn(async () => ({ count: 0 })),
    create: vi.fn(async ({ data }) => {
      if (keys.some((key) => key.oidcTokenId === data.oidcTokenId))
        throw Object.assign(new Error("Unique constraint"), { code: "P2002" });
      keys.push({ ...data, revokedAt: null });
      return { id: `key-${keys.length}` };
    }),
    findUnique: vi.fn(async ({ where }) => {
      const key = keys.find(({ tokenHash }) => tokenHash === where.tokenHash);
      return key && { ...key, trustedPublisher: publisher };
    }),
  },
  auditLog: { create: vi.fn() },
  authEmailRateLimit: {
    findUnique: vi.fn(async () => ({ count: requests, expiresAt: new Date(Date.now() + DAY) })),
    findMany: vi.fn(async () => []),
    update: vi.fn(),
  },
  package: { findFirst: vi.fn(async () => null) },
};

const claims = () => {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: issuer,
    aud: origin,
    iat: now,
    nbf: now - 600,
    exp: now + 300,
    jti: "11111111-1111-4111-8111-111111111111",
    event_name: "push",
    repository: "Owner/Library",
    repository_id: "1",
    repository_owner: "Owner",
    repository_owner_id: "2",
    job_workflow_ref: "Owner/Library/.github/workflows/release.yml@refs/tags/v1.0.0",
    run_id: "42",
  };
};
async function exchange(
  overrides: Record<string, unknown> = {},
  { username = "Owner_Name", key = signingKey }: { username?: string; key?: JsonWebKey } = {},
) {
  // What the NuGet/login action sends.
  return app.request(
    "/api/v2/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await sign({ ...claims(), ...overrides }, key as never)}`,
        "User-Agent": "nuget/login-action",
      },
      body: JSON.stringify({ username, tokenType: "ApiKey" }),
    },
    { NUGET_PUBLIC_ORIGIN: origin },
  );
}

beforeAll(async () => {
  const [first, second] = await Promise.all([keyPair("github"), keyPair("github")]);
  signingKey = first[0];
  jwks = [first[1]];
  foreignKey = second[0];
});
beforeEach(() => {
  vi.clearAllMocks();
  setDbProvider(async () => db as never);
  keys = [];
  others = [];
  requests = 0;
  publisher = {
    id: "publisher",
    userId: "owner",
    repositoryOwner: "owner",
    repository: "library",
    workflow: "release.yml",
    environment: null,
    packageIds: [],
    repositoryOwnerId: "2",
    repositoryId: "1",
    createdAt: new Date(Date.now() - 30 * DAY),
    lastUsedAt: null,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      expect(url).toBe(`${issuer}/.well-known/jwks`);
      return Response.json({ keys: jwks });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("NuGet trusted publishing", () => {
  it("exchanges a workflow token for a push key that lasts an hour", async () => {
    const response = await exchange();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = await response.json();
    expect(body).toEqual({
      tokenType: "ApiKey",
      apiKey: expect.stringMatching(/^bn_[a-f0-9]{64}$/u),
      expires: keys[0].expiresAt.toISOString(),
    });
    const lifetime = keys[0].expiresAt.getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(59 * 60_000);
    expect(lifetime).toBeLessThanOrEqual(60 * 60_000);
    expect(keys[0]).toMatchObject({
      userId: "owner",
      tokenHash: createHash("sha256").update(body.apiKey).digest("hex"),
      trustedPublisherId: "publisher",
    });
    expect(publisher.lastUsedAt).toBeInstanceOf(Date);
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({
      userId: "owner",
      action: "account.apiKeyCreated",
      details: expect.stringContaining("repository: Owner/Library, run: 42"),
    });
    // The key is accepted where a push key is: the missing package is what fails.
    const unlisted = await app.request("/api/v2/package/Library/1.0.0", {
      method: "DELETE",
      headers: { "X-NuGet-ApiKey": body.apiKey },
    });
    expect(unlisted.status).toBe(404);
  });

  it("exchanges each token once", async () => {
    expect((await exchange()).status).toBe(200);
    const again = await exchange();
    expect(again.status).toBe(401);
    expect(await again.json()).toEqual({ error: "The token was already exchanged for an API key" });
    expect(keys).toHaveLength(1);
  });

  it.each<[string, Record<string, unknown>]>([
    ["another audience", { aud: "https://www.nuget.org" }],
    ["another issuer", { iss: `${issuer}/other` }],
    ["an expired token", { exp: Math.floor(Date.now() / 1000) - 1 }],
    ["a token without an expiry", { exp: undefined }],
    ["a token without an identifier", { jti: undefined }],
    ["a token without the repository's ID", { repository_id: undefined }],
    ["pull_request_target", { event_name: "pull_request_target" }],
  ])("rejects %s before it reads the account", async (_, overrides) => {
    const response = await exchange(overrides);
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(db.nugetTrustedPublisher.findMany).not.toHaveBeenCalled();
  });

  it("rejects a token that GitHub did not sign", async () => {
    expect((await exchange({}, { key: foreignKey })).status).toBe(401);
    const unsigned = [{ alg: "none", typ: "JWT", kid: "github" }, claims()]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".");
    const response = await app.request(
      "/api/v2/token",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${unsigned}.` },
        body: JSON.stringify({ username: "owner_name", tokenType: "ApiKey" }),
      },
      { NUGET_PUBLIC_ORIGIN: origin },
    );
    expect(response.status).toBe(401);
    expect(db.nugetTrustedPublisher.findMany).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>]>([
    ["another repository", { repository: "owner/other", repository_id: "1" }],
    ["a repository that took over the name", { repository_id: "9" }],
    ["an owner that took over the name", { repository_owner_id: "9" }],
    ["another workflow", { job_workflow_ref: "Owner/Library/.github/workflows/ci.yml@refs/x" }],
    [
      "a workflow of another repository",
      { job_workflow_ref: "evil/library/.github/workflows/release.yml@refs/x" },
    ],
    [
      "a workflow whose name only starts the same",
      { job_workflow_ref: "Owner/Library/.github/workflows/release.yml.yml@refs/x" },
    ],
  ])("rejects %s", async (_, overrides) => {
    const response = await exchange(overrides);
    expect(response.status).toBe(401);
    expect(keys).toEqual([]);
  });

  it("requires the environment only when one is registered", async () => {
    publisher.environment = "Release";
    expect((await exchange()).status).toBe(401);
    expect((await exchange({ environment: "staging" })).status).toBe(401);
    expect((await exchange({ environment: "release" })).status).toBe(200);
    publisher.environment = null;
    expect((await exchange({ environment: "staging", jti: "other" })).status).toBe(200);
  });

  it("prefers the publisher of the environment, which can have other packages", async () => {
    others = [{ ...publisher, id: "production", environment: "production", packageIds: ["Other"] }];
    await exchange({ environment: "production" });
    await exchange({ environment: "staging", jti: "other" });
    expect(db.nugetToken.create.mock.calls.map(([{ data }]) => data.trustedPublisherId)).toEqual([
      "production",
      "publisher",
    ]);
  });

  it("limits a key to the packages of its publisher", async () => {
    const { apiKey } = await (await exchange()).json();
    const headers = { "X-NuGet-ApiKey": apiKey };
    const push = (id: string) =>
      app.request("/api/v2/package", {
        method: "PUT",
        headers,
        body: zipSync({
          [`${id}.nuspec`]: strToU8(
            `<package><metadata><id>${id}</id><version>1.0.0</version><authors>A</authors><description>D</description></metadata></package>`,
          ),
        }),
      });
    const change = (method: string, id: string) =>
      app.request(`/api/v2/package/${id}/1.0.0`, { method, headers });
    publisher.packageIds = ["Example.Library", "Example.Extension"];
    const refused = [
      await push("Example.Other"),
      await change("DELETE", "Example.Other"),
      await change("POST", "Example.Library.Core"),
    ];
    for (const response of refused) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        message: "This API key may not publish this package",
      });
    }
    // A limited key is refused before anything about the package is read.
    expect(db.package.findFirst).not.toHaveBeenCalled();
    db.package.findFirst.mockResolvedValue({ userId: "someone-else", Release: [] } as never);
    // Past the limit, the ownership of the package is still checked.
    const owned = await push("example.LIBRARY");
    expect(await owned.json()).toEqual({ message: "Package belongs to another account" });
    expect((await change("DELETE", "example.library")).status).toBe(403);
    expect(db.package.findFirst).toHaveBeenCalledTimes(2);
  });

  it("answers an unknown user as it answers an unknown workflow", async () => {
    const error = async (response: Response) => (await response.json()).error;
    const unknown = await error(await exchange({}, { username: "nobody" }));
    publisher.workflow = "other.yml";
    const mismatch = await error(await exchange());
    expect(unknown).toContain(claims().job_workflow_ref);
    expect(unknown.replace("nobody", "Owner_Name")).toBe(mismatch);
  });

  it("confirms a repository on its first exchange, and only within seven days", async () => {
    Object.assign(publisher, { repositoryId: null, repositoryOwnerId: null });
    expect((await exchange()).status).toBe(401);
    publisher.createdAt = new Date(Date.now() - 7 * DAY + 60_000);
    expect((await exchange()).status).toBe(200);
    expect(publisher).toMatchObject({ repositoryId: "1", repositoryOwnerId: "2" });
    // From here on, the name alone is not enough.
    expect((await exchange({ jti: "other", repository_id: "9" })).status).toBe(401);
  });

  it("rechecks the publisher when it issues the key", async () => {
    db.nugetTrustedPublisher.findUnique.mockResolvedValueOnce({ ...publisher, repositoryId: "9" });
    expect((await exchange()).status).toBe(401);
    expect(keys).toEqual([]);
  });

  it("limits the keys of an account", async () => {
    requests = 100;
    const response = await exchange();
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBeTruthy();
    expect(keys).toEqual([]);
  });

  it("reports an outage of GitHub as its own failure, not the token's", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect((await exchange()).status).toBe(500);
  });

  it.each([
    [{}, "{}", 401],
    [{ Authorization: "Basic abc" }, "{}", 401],
    [{ Authorization: "Bearer abc" }, "not json", 400],
    [{ Authorization: "Bearer abc" }, '{"username":"owner_name"}', 400],
    [{ Authorization: "Bearer abc" }, '{"username":"owner_name","tokenType":"ApiKey"}', 401],
  ])("explains an unusable request: %j %s", async (headers, body, status) => {
    const response = await app.request("/api/v2/token", {
      method: "POST",
      headers: headers as Record<string, string>,
      body,
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: expect.any(String) });
  });
});

describe("trusted workflow settings", () => {
  const parse = (repository: string, workflow = "release.yml", environment = "", packageIds = "") =>
    parseNugetTrustedWorkflow({ repository, workflow, environment, packageIds });
  it.each(["b-editor/beutl", " https://github.com/b-editor/beutl.git ", "b-editor/beutl/"])(
    "reads the repository %s",
    (repository) => {
      expect(parse(repository, ".github/workflows/release.yaml", " prod ")).toEqual({
        repositoryOwner: "b-editor",
        repository: "beutl",
        workflow: "release.yaml",
        environment: "prod",
        packageIds: [],
      });
    },
  );
  it("reads package IDs, and drops those that repeat", () => {
    expect(parse("a/b", "c.yml", "", " A.B, c\nd-e  a.b,")?.packageIds).toEqual([
      "a.b",
      "c",
      "d-e",
    ]);
    expect(parse("a/b", "c.yml", "", Array.from({ length: 101 }, (_, i) => `p${i}`).join())).toBe(
      null,
    );
  });
  it.each([
    ["beutl"],
    ["b-editor/.."],
    ["b-editor/beutl/issues"],
    ["https://gitlab.com/b-editor/beutl"],
    ["b-editor/beutl?x"],
    ["b-editor/beutl", "release"],
    ["b-editor/beutl", "../release.yml"],
    ["b-editor/beutl", "release.yml@main.yml"],
    ["b-editor/beutl", "release.yml", "a\u0000b"],
    ["b-editor/beutl", "release.yml", "", "Library.*"],
  ])("rejects %s %s %s %s", (...input) => {
    expect(parse(...(input as [string]))).toBeNull();
  });
});
