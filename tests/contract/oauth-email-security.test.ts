import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { setDbProvider } from "@beutl/db";
import { getAuth as getWebAuth } from "../../apps/web/src/lib/better-auth";
import { getAuth as getAdminAuth } from "../../apps/admin/src/lib/better-auth";
import { betterAuth } from "../../apps/web/node_modules/better-auth";
import { memoryAdapter } from "../../apps/web/node_modules/better-auth/dist/adapters/memory-adapter/index.mjs";
import { validateOAuthUserInfo } from "@beutl/next/auth-hooks";
import { sendMagicLinkEmail } from "@beutl/next/magic-link-email";
import { runWithCloudflareContext } from "@beutl/next/cloudflare-context";
import { GET as webRoute } from "../../apps/web/src/app/api/auth/[...all]/route";
import { GET as adminRoute } from "../../apps/admin/src/app/api/auth/[...all]/route";

vi.mock("@beutl/next/audit-log", () => ({
  addAuditLog: vi.fn(),
  auditLogActions: { authjs: {} },
}));
vi.mock("@beutl/next/magic-link-email", () => ({ sendMagicLinkEmail: vi.fn() }));

const ORIGIN = "http://localhost:3000";
const SECRET = "oauth-email-security-test-secret-at-least-32-characters";
const owner = {
  id: "owner",
  name: "Owner",
  email: "owner@example.com",
  emailVerified: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const savedSession = {
  id: "existing-session",
  token: "existing-session-token",
  userId: owner.id,
  createdAt: new Date(),
  updatedAt: new Date(),
  expiresAt: new Date(Date.now() + 86_400_000),
};

let profile: { id: number; login: string; email: string | null };
let emails: { email: string; primary: boolean; verified: boolean }[];
let emailStatus: number;
let tokenAnswer: Promise<void>;
let removedAccounts: string[];
let passkeyCount: number;
let passkeyVerifiedAt: Date | null;

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  vi.stubEnv("BETTER_AUTH_SECRET", SECRET);
  vi.stubEnv("BETTER_AUTH_COOKIE_DOMAIN", "");
  vi.stubEnv("AUTH_GITHUB_ID", "test-github-client");
  vi.stubEnv("AUTH_GITHUB_SECRET", "test-github-secret");
  vi.stubEnv("AUTH_GOOGLE_ID", "test-google-client");
  vi.stubEnv("AUTH_GOOGLE_SECRET", "test-google-secret");
  profile = { id: 1234, login: "github-owner", email: owner.email };
  emails = [{ email: owner.email, primary: true, verified: true }];
  emailStatus = 200;
  tokenAnswer = Promise.resolve();
  removedAccounts = [];
  passkeyCount = 0;
  passkeyVerifiedAt = null;
  const prisma = {
    auditLog: {
      findFirst: async ({
        where,
      }: {
        where: { userId: string; action: string; details: string };
      }) =>
        where.userId === owner.id &&
        where.action === "account.signInMethodDeleted" &&
        removedAccounts.includes(where.details)
          ? { id: "removal" }
          : null,
    },
    passkey: { count: async () => passkeyCount },
    session: { findUnique: async () => ({ ...savedSession, passkeyVerifiedAt }) },
    profile: { findFirst: async () => null, create: async () => ({}) },
    authEmailRateLimit: {
      findUnique: async () => null,
      findMany: async () => [],
      upsert: async () => ({}),
    },
    $transaction: async (work: (tx: unknown) => unknown) => work(prisma),
  };
  setDbProvider(async () => prisma as never);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://github.com/login/oauth/access_token") {
        await tokenAnswer;
        return Response.json({
          access_token: "test-token",
          token_type: "bearer",
          scope: "read:user,user:email",
        });
      }
      if (url === "https://api.github.com/user") return Response.json(profile);
      if (url === "https://api.github.com/user/emails") {
        return Response.json(emailStatus === 200 ? emails : { message: "Forbidden" }, {
          status: emailStatus,
        });
      }
      throw new Error(`Unexpected OAuth request: ${url}`);
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function setup(getAuth = getWebAuth, linked = false, existingUser = true) {
  const db = {
    user: existingUser ? [{ ...owner }] : [],
    account: linked
      ? [
          {
            id: "github-account",
            providerId: "github",
            accountId: "1234",
            userId: owner.id,
            // Saved before tokens were encrypted.
            accessToken: "plain-text-token",
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ]
      : [],
    session: existingUser ? [{ ...savedSession }] : [],
    verification: [],
    passkey: [],
  };
  const configured = await getAuth();
  const auth = betterAuth({
    ...configured.options,
    // Unlike a real database, the memory adapter accepts a primary key twice.
    database: (options) => {
      const adapter = memoryAdapter(db)(options);
      return {
        ...adapter,
        create: async (input) => {
          const rows: { id: string }[] = db[input.model as keyof typeof db] ?? [];
          if (input.forceAllowId && rows.some((row) => row.id === input.data.id))
            throw new Error("duplicate key");
          return adapter.create(input);
        },
      };
    },
    logger: { disabled: true },
  });
  return { db, auth };
}

type TestAuth = Awaited<ReturnType<typeof setup>>["auth"];

async function completeOAuth(auth: TestAuth, link = false) {
  return auth.handler((await startOAuth(auth, link))());
}

/** Starts at the app and returns what the provider sends the browser back with. */
async function startOAuth(auth: TestAuth, link = false) {
  const signature = createHmac("sha256", SECRET).update(savedSession.token).digest("base64");
  const response = await auth.handler(
    new Request(`${ORIGIN}/api/auth/${link ? "link-social" : "sign-in/social"}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        ...(link
          ? {
              cookie: `better-auth.session_token=${encodeURIComponent(`${savedSession.token}.${signature}`)}`,
            }
          : {}),
      },
      body: JSON.stringify({ provider: "github", callbackURL: "/en/dashboard" }),
    }),
  );
  expect(response.status).toBe(200);
  const authorization = new URL((await response.json()).url);
  const callback = new URL(`${ORIGIN}/api/auth/callback/github`);
  callback.searchParams.set("code", "test-code");
  callback.searchParams.set("state", authorization.searchParams.get("state")!);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return () => new Request(callback, { headers: { cookie } });
}

function sessionCookie(response: Response) {
  const cookie = response.headers.getSetCookie().find((value) => value.includes("session_token="));
  return cookie?.split(";")[0];
}

// The provider returns "test-token"; the database must hold neither it nor an earlier plain one.
function expectEncryptedToken(account: object) {
  expect(account).toMatchObject({ accessToken: expect.stringMatching(/^[0-9a-f]{40,}$/u) });
}

describe.each([
  { name: "web", getAuth: getWebAuth },
  { name: "admin", getAuth: getAdminAuth },
])("$name GitHub OAuth", ({ getAuth }) => {
  it("signs in with a magic link whose token is stored only as a hash", async () => {
    const { auth, db } = await setup(getAuth);
    await auth.api.signInMagicLink({
      headers: new Headers(),
      body: { email: owner.email, callbackURL: "/en/dashboard" },
    });
    const [{ token, url }] = vi.mocked(sendMagicLinkEmail).mock.lastCall as never as [
      { token: string; url: string },
    ];
    expect(new URL(url).searchParams.get("token")).toBe(token);
    expect(db.verification).toHaveLength(1);
    expect(JSON.stringify(db.verification)).not.toContain(token);

    const response = await auth.handler(new Request(url));

    expect(response.headers.get("location")).toBe(`${ORIGIN}/en/dashboard`);
    expect(db.session).toHaveLength(2);
    expect(db.verification).toHaveLength(0);
  });

  it.each(["verified", "unverified", "email API unavailable"])(
    "signs in an existing provider identity after an email change: %s",
    async (verification) => {
      const { auth, db } = await setup(getAuth, true);
      profile.email = "changed@example.com";
      emails = [{ email: profile.email, primary: true, verified: verification === "verified" }];
      if (verification === "email API unavailable") emailStatus = 403;
      // An email match must not redirect an already-linked identity to another user.
      db.user.push({ ...owner, id: "other", email: profile.email });

      const response = await completeOAuth(auth);

      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/en/dashboard");
      expect(db.session).toHaveLength(2);
      expect(db.session.every((session) => session.userId === owner.id)).toBe(true);
      expect(db.session.find((session) => session.id === savedSession.id)).toEqual(savedSession);
      expect(db.user.find((user) => user.id === owner.id)?.email).toBe(owner.email);
      expect(db.account).toHaveLength(1);
      expectEncryptedToken(db.account[0]);
    },
  );

  it("refuses implicit linking through an unverified matching email", async () => {
    const { auth, db } = await setup(getAuth);
    emails[0].verified = false;

    const response = await completeOAuth(auth);

    expect(new URL(response.headers.get("location")!).searchParams.get("error")).toBe(
      "account_not_linked",
    );
    expect(db.account).toEqual([]);
    expect(db.session).toEqual([savedSession]);
  });

  it("links a new provider identity with a verified matching email", async () => {
    const { auth, db } = await setup(getAuth);

    const response = await completeOAuth(auth);

    expect(response.headers.get("location")).toBe("/en/dashboard");
    expect(db.account).toEqual([
      expect.objectContaining({ providerId: "github", accountId: "1234", userId: owner.id }),
    ]);
    expectEncryptedToken(db.account[0]);
    expect(db.session).toHaveLength(2);
  });

  it("does not bring back an identity that the user removed, unless they add it again", async () => {
    removedAccounts = ["provider: github, accountId: 1234"];
    const { auth, db } = await setup(getAuth);

    const response = await completeOAuth(auth);

    expect(response.headers.get("location")).toContain("signInMethodRemoved");
    expect(db.account).toEqual([]);
    expect(db.session).toEqual([savedSession]);

    await completeOAuth(auth, true);
    expect(db.account).toEqual([
      expect.objectContaining({ providerId: "github", accountId: "1234", userId: owner.id }),
    ]);
  });

  it("refuses an unverified explicit link without revoking the owner's session", async () => {
    const { auth, db } = await setup(getAuth);
    emails[0].verified = false;

    const response = await completeOAuth(auth, true);

    expect(new URL(response.headers.get("location")!).searchParams.get("error")).toBe(
      "githubEmailNotVerified",
    );
    expect(db.account).toEqual([]);
    expect(db.session).toEqual([
      expect.objectContaining({
        id: savedSession.id,
        token: savedSession.token,
        userId: owner.id,
      }),
    ]);
  });
});

describe("passkey registration", () => {
  async function requestOptions(auth: TestAuth) {
    const signature = createHmac("sha256", SECRET).update(savedSession.token).digest("base64");
    return auth.handler(
      new Request(`${ORIGIN}/api/auth/passkey/generate-register-options`, {
        headers: {
          cookie: `better-auth.session_token=${encodeURIComponent(`${savedSession.token}.${signature}`)}`,
        },
      }),
    );
  }

  it.each([
    ["the first passkey", 0, null, 200],
    ["another passkey without a confirmation", 1, null, 403],
    ["another passkey after an old confirmation", 1, 6, 403],
    ["another passkey after a recent confirmation", 1, 1, 200],
  ])("lets a session add %s only when it may", async (_, count, minutes, status) => {
    passkeyCount = count;
    passkeyVerifiedAt = minutes === null ? null : new Date(Date.now() - minutes * 60_000);
    const { auth } = await setup(getWebAuth);
    const response = await requestOptions(auth);
    expect(response.status).toBe(status);
    if (status === 403)
      expect(await response.json()).toMatchObject({ code: "PASSKEY_VERIFICATION_REQUIRED" });
  });

  it("is not available in the admin console, which shares the session", async () => {
    const { auth } = await setup(getAdminAuth);
    expect((await requestOptions(auth)).status).toBe(404);
  });
});

describe("validateOAuthUserInfo", () => {
  it.each(["github", "google", "another"])("needs a verified email from %s", (providerId) => {
    const check = (action: "create-user" | "link-account" | "sign-in", emailVerified: boolean) =>
      validateOAuthUserInfo({
        user: { emailVerified },
        source: { method: "oauth", action, oauth: { providerId } } as never,
      });
    for (const action of ["create-user", "link-account"] as const) {
      expect(check(action, false)).toMatchObject({ error: `${providerId}EmailNotVerified` });
      expect(check(action, true)).toBeUndefined();
    }
    // An identity that is already linked keeps working after its email changes.
    expect(check("sign-in", false)).toBeUndefined();
  });
});

// Safari on iOS can drop the callback while the provider is still answering, and request it again.
async function repeatCallback(auth: TestAuth, callback: () => Request) {
  const { promise, resolve } = Promise.withResolvers<void>();
  tokenAnswer = promise;
  const first = auth.handler(callback());
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  const second = auth.handler(callback());
  resolve();
  return Promise.all([first, second]);
}

describe.each([
  { name: "web", getAuth: getWebAuth, route: webRoute },
  { name: "admin", getAuth: getAdminAuth, route: adminRoute },
])("$name repeated OAuth callback", ({ getAuth, route }) => {
  it("signs in with the session of the first request", async () => {
    const { auth, db } = await setup(getAuth, true);
    const callback = await startOAuth(auth);

    const [first, second] = await repeatCallback(auth, callback);
    const later = await auth.handler(callback());

    expect(sessionCookie(first)).toBeDefined();
    for (const repeat of [second, later]) {
      expect(repeat.headers.get("location")).toBe("/en/dashboard");
      expect(sessionCookie(repeat)).toBe(sessionCookie(first));
    }
    expect(db.session).toHaveLength(2);
    const exchanges = vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).endsWith("/login/oauth/access_token"));
    expect(exchanges).toHaveLength(1);
  });

  it("repeats why the first request was refused", async () => {
    const { auth, db } = await setup(getAuth);
    emails[0].verified = false;
    const callback = await startOAuth(auth);

    const [first, second] = await repeatCallback(auth, callback);

    expect(first.headers.get("location")).toContain("error=account_not_linked");
    expect(second.headers.get("location")).toBe(first.headers.get("location"));
    expect(db.session).toEqual([savedSession]);
  });

  it("keeps waiting for the first request after another repeat gave up", async () => {
    const { auth } = await setup(getAuth, true);
    const callback = await startOAuth(auth);
    const { promise, resolve } = Promise.withResolvers<void>();
    tokenAnswer = promise;
    const first = auth.handler(callback());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    let gaveUp: Response | undefined;
    void auth.handler(callback()).then((response) => (gaveUp = response));
    await vi.waitFor(
      async () => {
        await vi.advanceTimersByTimeAsync(1_000);
        expect(gaveUp).toBeDefined();
      },
      { timeout: 4_000, interval: 10 },
    );
    vi.useRealTimers();

    const last = auth.handler(callback());
    resolve();

    expect(gaveUp?.headers.get("location")).toContain("error=state_mismatch");
    expect((await last).headers.get("location")).toBe("/en/dashboard");
    expect(sessionCookie(await last)).toBe(sessionCookie(await first));
  });

  it.each([
    "from another browser",
    "with another code",
    "to another provider's callback",
    "after a minute",
  ])("refuses a repeat %s", async (when) => {
    const { auth, db } = await setup(getAuth, true);
    const callback = await startOAuth(auth);
    await auth.handler(callback());
    let repeat = callback();
    if (when === "from another browser") repeat = new Request(repeat.url);
    if (when === "with another code")
      repeat = new Request(repeat.url.replace("test-code", "other-code"), repeat);
    if (when === "to another provider's callback")
      repeat = new Request(repeat.url.replace("/github?", "/google?"), repeat);
    if (when === "after a minute") vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });

    const response = await auth.handler(repeat);

    expect(response.headers.get("location")).toContain("error=state_mismatch");
    expect(sessionCookie(response)).toBeUndefined();
    expect(db.session).toHaveLength(2);
    // However the URL is varied, one sign-in leaves one row at most.
    expect(db.verification.length).toBeLessThanOrEqual(1);
  });

  it("keeps the Worker running until a request is done, even if its browser leaves", async () => {
    const waitUntil = vi.fn();
    const ctx = { waitUntil, passThroughOnException: vi.fn() };

    const response = await runWithCloudflareContext({ env: {}, ctx }, () =>
      route(new Request(`${ORIGIN}/api/auth/ok`)),
    );

    expect(response.status).toBe(200);
    expect(await waitUntil.mock.calls[0][0]).toBe(response);
  });
});

describe("GitHub user provisioning", () => {
  it.each([false, true])(
    "requires a verified email for a new user: verified=%s",
    async (verified) => {
      const { auth, db } = await setup(getWebAuth, false, false);
      emails[0].verified = verified;

      const response = await completeOAuth(auth);

      if (verified) {
        expect(response.headers.get("location")).toBe("/en/dashboard");
        expect(db.user).toEqual([
          expect.objectContaining({ email: owner.email, emailVerified: true }),
        ]);
        expect(db.account).toHaveLength(1);
        expect(db.session).toHaveLength(1);
      } else {
        expect(new URL(response.headers.get("location")!).searchParams.get("error")).toBe(
          "githubEmailNotVerified",
        );
        expect(db.user).toEqual([]);
        expect(db.account).toEqual([]);
        expect(db.session).toEqual([]);
      }
    },
  );
});
