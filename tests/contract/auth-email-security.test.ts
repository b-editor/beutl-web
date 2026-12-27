import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { revokeAllUserSessions, setDbProvider } from "@beutl/db";
import { auth, getAuth } from "../../apps/web/src/lib/better-auth";
import { getAuth as getAdminAuth } from "../../apps/admin/src/lib/better-auth";
import {
  approveEmailChange,
  sendConfirmationEmail,
  updateEmail,
} from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/email/actions";
import { submit as requestAccountDeletion } from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/personal-data/actions";
import {
  deletePasskey,
  removeAccount,
  renamePasskey,
} from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/actions";
import { signUpWithEmailAction } from "../../apps/web/src/app/[lang]/(auth-flow)/account/sign-up/actions";
import { signInWithEmailAction } from "../../apps/web/src/app/[lang]/(auth-flow)/account/sign-in/actions";
import { signInWithEmailAction as adminSignIn } from "../../apps/admin/src/app/[lang]/account/sign-in/actions";
import { submitFeedback } from "../../apps/web/src/app/[lang]/(main)/feedback/actions";
import { limitAuthEmailSend, limitFeedbackSend } from "@beutl/next/auth-email-rate-limit";
import { consumePackageCheckoutLimit } from "../../apps/web/src/lib/package-checkout-rate-limit";

const external = vi.hoisted(() => ({
  headers: new Headers(),
  magicEmail: vi.fn(),
  confirmationEmail: vi.fn(),
  stripe: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => external.headers }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  RedirectType: { replace: "replace" },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@beutl/next/language", () => ({ getLanguage: async () => "en" }));
vi.mock("@beutl/next/audit-log", () => ({
  addAuditLog: vi.fn(),
  auditLogActions: { account: {}, authjs: {} },
}));
vi.mock("@beutl/next/magic-link-email", () => ({ sendMagicLinkEmail: external.magicEmail }));
vi.mock("@beutl/email", () => ({
  emailButton: (url: string) => url,
  sendEmail: external.confirmationEmail,
}));
vi.mock("@/lib/stripe/customer", () => ({ updateCustomerEmailIfExist: external.stripe }));

const SECRET = "auth-email-security-test-secret-at-least-32-characters";
type Row = Record<string, any>;
let user: Row;
let sessions: Map<string, Row>;
let tokens: Map<string, Row>;
let counters: Map<string, Row>;
let transactions: Promise<unknown>;
const db = {
  jwks: {
    findMany: vi.fn(async () => []),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
  },
  feedback: { create: vi.fn(async () => ({ id: "feedback" })) },
  profile: { findFirst: vi.fn() },
  user: { findFirst: vi.fn(), update: vi.fn() },
  session: { findFirst: vi.fn(), deleteMany: vi.fn() },
  refreshTokenFamily: { updateMany: vi.fn() },
  nativeAppAuth: { deleteMany: vi.fn() },
  oauthAccessToken: { deleteMany: vi.fn() },
  oauthRefreshToken: { deleteMany: vi.fn() },
  nativeDevice: { deleteMany: vi.fn() },
  nugetToken: { updateMany: vi.fn() },
  nugetTrustedPublisher: { deleteMany: vi.fn() },
  gitAccessToken: { updateMany: vi.fn() },
  verification: { create: vi.fn() },
  confirmationToken: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
  authEmailRateLimit: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  },
  $transaction: vi.fn(),
};

function headers(cached: string[] = [], sessionId = "session-1") {
  const token = sessions.get(sessionId)?.token ?? "session-token-1";
  const signature = createHmac("sha256", SECRET).update(token).digest("base64");
  return new Headers({
    cookie: [
      `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`,
      ...cached,
    ].join("; "),
    origin: "http://localhost:3000",
    "sec-fetch-site": "same-origin",
    "cf-connecting-ip": "203.0.113.5",
    "x-url": "http://localhost:3000/en/dashboard/account/email",
  });
}
function equals(actual: unknown, expected: any) {
  return (
    actual === (typeof expected === "object" && expected !== null ? expected.equals : expected)
  );
}
function form(email: string) {
  const data = new FormData();
  data.set("email", email);
  return data;
}
function changeForm() {
  const data = new FormData();
  data.set("newEmail", "new@example.com");
  return data;
}
function emailLink(index: number) {
  return new URL(/http[^\s]+/.exec(external.confirmationEmail.mock.calls[index][0].body)![0]);
}
async function approve(link: URL) {
  return approveEmailChange(link.searchParams.get("token")!, link.searchParams.get("identifier")!);
}
async function confirm(link: URL) {
  return updateEmail(link.searchParams.get("token")!, link.searchParams.get("identifier")!);
}
const failed = "redirect:/en/dashboard/account/email?status=emailUpdateFailed";

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.stubEnv("BETTER_AUTH_SECRET", SECRET);
  vi.stubEnv("AUTH_SECRET", "auth-email-confirmation-test-secret");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("BETTER_AUTH_COOKIE_DOMAIN", "");
  vi.stubEnv("AUTH_GOOGLE_ID", "test-google-id");
  vi.stubEnv("AUTH_GOOGLE_SECRET", "test-google-secret");
  vi.stubEnv("AUTH_GITHUB_ID", "test-github-id");
  vi.stubEnv("AUTH_GITHUB_SECRET", "test-github-secret");
  const now = new Date();
  user = {
    id: "owner",
    name: "Owner",
    email: "owner@example.com",
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  };
  sessions = new Map([
    [
      "session-1",
      {
        id: "session-1",
        token: "session-token-1",
        userId: "owner",
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + 30 * 86400000),
      },
    ],
  ]);
  tokens = new Map();
  counters = new Map();
  transactions = Promise.resolve();
  db.profile.findFirst.mockResolvedValue({
    userId: "owner",
    userName: "owner",
    displayName: "Owner",
    iconFileId: null,
  });
  db.user.findFirst.mockImplementation(async ({ where }) =>
    where.email && !equals(user.email, where.email) ? null : { ...user },
  );
  db.user.update.mockImplementation(async ({ where, data }) => {
    if (where.email && where.email !== user.email) throw new Error("Email changed concurrently");
    Object.assign(user, data);
    return { ...user };
  });
  db.session.findFirst.mockImplementation(async ({ where }) => {
    const row = [...sessions.values()].find(
      (s) =>
        (!where.id || equals(s.id, where.id)) &&
        (!where.token || equals(s.token, where.token)) &&
        (!where.userId || equals(s.userId, where.userId)) &&
        (!where.expiresAt || s.expiresAt > where.expiresAt.gt) &&
        (!where.user?.email || equals(user.email, where.user.email)),
    );
    return row ? { ...row } : null;
  });
  db.session.deleteMany.mockImplementation(async ({ where }) => {
    let count = 0;
    for (const [id, session] of sessions)
      if (!where.userId || session.userId === where.userId) {
        sessions.delete(id);
        count++;
        for (const [key, token] of tokens) if (token.sessionId === id) tokens.delete(key);
      }
    return { count };
  });
  for (const revoke of [
    db.refreshTokenFamily.updateMany,
    db.nativeAppAuth.deleteMany,
    db.oauthAccessToken.deleteMany,
    db.oauthRefreshToken.deleteMany,
    db.nativeDevice.deleteMany,
    db.nugetToken.updateMany,
    db.nugetTrustedPublisher.deleteMany,
    db.gitAccessToken.updateMany,
  ])
    revoke.mockResolvedValue({ count: 0 });
  db.verification.create.mockImplementation(async ({ data }) => ({
    id: crypto.randomUUID(),
    ...data,
  }));
  db.confirmationToken.create.mockImplementation(async ({ data }) => {
    tokens.set(`${data.identifier}:${data.token}`, { ...data });
    return { ...data };
  });
  db.confirmationToken.findUnique.mockImplementation(async ({ where }) => {
    const token = tokens.get(
      `${where.identifier_token.identifier}:${where.identifier_token.token}`,
    );
    if (!token) return null;
    const source = sessions.get(token.sessionId);
    return { ...token, session: source ? { ...source } : null, user: { email: user.email } };
  });
  db.confirmationToken.deleteMany.mockImplementation(async ({ where }) => {
    const key = `${where.identifier}:${where.token}`;
    const token = tokens.get(key);
    const source = token && sessions.get(token.sessionId);
    if (
      !token ||
      token.purpose !== where.purpose ||
      token.userId !== where.userId ||
      token.expires <= where.expires.gt ||
      (where.sessionId &&
        (token.sessionId !== where.sessionId ||
          token.sourceEmail !== where.sourceEmail ||
          !source ||
          source.expiresAt <= where.expires.gt ||
          user.email !== where.sourceEmail))
    )
      return { count: 0 };
    tokens.delete(key);
    return { count: 1 };
  });
  db.authEmailRateLimit.findUnique.mockImplementation(async ({ where }) =>
    counters.has(where.key) ? { ...counters.get(where.key) } : null,
  );
  db.authEmailRateLimit.findMany.mockImplementation(async ({ where, take }) =>
    [...counters.values()].filter((r) => r.expiresAt <= where.expiresAt.lte).slice(0, take),
  );
  db.authEmailRateLimit.upsert.mockImplementation(async ({ where, create, update }) => {
    const row = counters.has(where.key) ? { ...counters.get(where.key), ...update } : { ...create };
    counters.set(where.key, row);
    return row;
  });
  db.authEmailRateLimit.update.mockImplementation(async ({ where, data }) => {
    const row = counters.get(where.key)!;
    row.count += data.count.increment;
    return row;
  });
  db.authEmailRateLimit.deleteMany.mockImplementation(async ({ where }) => {
    for (const key of where.key.in)
      if (counters.get(key)?.expiresAt <= where.expiresAt.lte) counters.delete(key);
    return { count: 0 };
  });
  db.$transaction.mockImplementation((callback) => {
    const work = transactions.then(() => callback(db));
    transactions = work.catch(() => undefined);
    return work;
  });
  external.stripe.mockResolvedValue({ status: "updated" });
  setDbProvider(async () => db as never);
  external.headers = headers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("feedback admission", () => {
  function feedback(email = "sender@example.com") {
    const data = new FormData();
    for (const [key, value] of Object.entries({
      name: "Sender",
      email,
      category: "OTHER",
      message: "Feedback",
    }))
      data.set(key, value);
    return data;
  }
  it("removes control characters from the subject and keeps the HTML escaped", async () => {
    const data = feedback();
    const name = "Alice\r\n\t\u0000\u007f\u0085\u2028\u2029\u202eBob <&> テスト";
    data.set("name", name);
    expect(await submitFeedback({}, data)).toMatchObject({ success: true });
    const mail = external.confirmationEmail.mock.calls[0][0];
    expect(mail.subject).toBe("[Feedback] Other: from AliceBob <&> テスト");
    expect(mail.body).toContain("Bob &lt;&amp;&gt; テスト");
    expect(db.feedback.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name }),
      }),
    );
  });

  it("limits anonymous concurrent submissions before saving or sending", async () => {
    external.headers = new Headers({ "cf-connecting-ip": "203.0.113.5" });
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) => submitFeedback({}, feedback(`sender${i}@example.com`))),
    );
    expect(results.filter((result) => result.success)).toHaveLength(3);
    expect(
      results
        .filter((result) => !result.success)
        .every((result) => result.message?.includes("Too many")),
    ).toBe(true);
    expect(db.feedback.create).toHaveBeenCalledTimes(3);
    expect(external.confirmationEmail).toHaveBeenCalledTimes(3);
    expect(
      db.feedback.create.mock.calls.every(([input]: any[]) => input.data.userId === null),
    ).toBe(true);
    // Rejected feedback must not consume the independent authentication budget.
    await expect(
      limitAuthEmailSend("owner@example.com", external.headers),
    ).resolves.toBeUndefined();
  });

  it("shares a ceiling across different IPs and expires it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (let i = 0; i < 100; i++)
      await limitFeedbackSend(new Headers({ "cf-connecting-ip": `203.0.113.${i + 1}` }));
    const fresh = new Headers({ "cf-connecting-ip": "198.51.100.1" });
    await expect(limitFeedbackSend(fresh)).rejects.toMatchObject({ statusCode: 429 });
    vi.setSystemTime(Date.now() + 60 * 60_000);
    await expect(limitFeedbackSend(fresh)).resolves.toBeUndefined();
  });

  it("does not trust forwarded IPs or accept input when the limiter is unavailable", async () => {
    for (let i = 0; i < 3; i++)
      await limitFeedbackSend(new Headers({ "x-forwarded-for": `203.0.113.${i + 1}` }));
    await expect(
      limitFeedbackSend(new Headers({ "x-forwarded-for": "198.51.100.1" })),
    ).rejects.toMatchObject({ statusCode: 429 });
    db.$transaction.mockRejectedValueOnce(new Error("database unavailable"));
    expect(await submitFeedback({}, feedback())).toMatchObject({ success: false });
    expect(db.feedback.create).not.toHaveBeenCalled();
    expect(external.confirmationEmail).not.toHaveBeenCalled();
  });
});

describe("package checkout admission", () => {
  it("caps concurrent attempts per user independently of authentication emails", async () => {
    const results = await Promise.all(
      Array.from({ length: 25 }, () => consumePackageCheckoutLimit("owner", external.headers)),
    );
    expect(results.filter((result) => result.allowed)).toHaveLength(10);
    expect(results.find((result) => !result.allowed)).toMatchObject({
      allowed: false,
      retryAfter: expect.any(Number),
    });
    await expect(
      limitAuthEmailSend("owner@example.com", external.headers),
    ).resolves.toBeUndefined();
  });

  it.each(["trusted IPv4", "trusted IPv6", "no trusted IP"])(
    "caps different users by %s without trusting forwarding headers",
    async (source) => {
      for (let i = 0; i <= 30; i++) {
        const headers = new Headers({
          "x-forwarded-for": `198.51.100.${i + 1}`,
          "x-real-ip": `198.51.100.${i + 1}`,
        });
        if (source === "trusted IPv4") headers.set("cf-connecting-ip", "203.0.113.1");
        if (source === "trusted IPv6")
          headers.set(
            "cf-connecting-ip",
            i % 2 ? "2001:0db8:0000:0001:0:0:0:1" : "2001:db8:0:1::2",
          );
        expect((await consumePackageCheckoutLimit(`user-${i}`, headers)).allowed).toBe(i < 30);
      }
    },
  );

  it.each(["user", "IP"])("keeps the hourly %s cap after minute windows expire", async (scope) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const perMinute = scope === "user" ? 10 : 30;
    for (let minute = 0; minute < 6; minute++) {
      for (let i = 0; i < perMinute; i++) {
        const userId = scope === "user" ? "owner" : `user-${minute}-${i}`;
        expect((await consumePackageCheckoutLimit(userId, external.headers)).allowed).toBe(true);
      }
      vi.setSystemTime(Date.now() + 61_000);
    }
    const userId = scope === "user" ? "owner" : "another-user";
    expect(await consumePackageCheckoutLimit(userId, external.headers)).toMatchObject({
      allowed: false,
      retryAfter: expect.any(Number),
    });
    vi.setSystemTime(Date.now() + 60 * 60_000);
    expect((await consumePackageCheckoutLimit(userId, external.headers)).allowed).toBe(true);
  });

  it("fails closed when the shared counters are unavailable", async () => {
    db.$transaction.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(consumePackageCheckoutLimit("owner", external.headers)).rejects.toThrow(
      "database unavailable",
    );
  });
});

/** Leaves the browser holding a session cookie cache whose session no longer exists. */
async function revokeButKeepCachedCookies() {
  const instance = await getAuth();
  const first = await instance.api.getSession({ headers: external.headers, returnHeaders: true });
  const cached = first.headers
    .getSetCookie()
    .filter((c) => c.startsWith("better-auth.session_data="))
    .map((c) => c.split(";")[0]);
  expect(cached).toHaveLength(1);
  await revokeAllUserSessions({ userId: "owner" });
  external.headers = headers(cached);
  expect((await auth.api.getSession({ headers: external.headers }))?.user.id).toBe("owner");
}

describe("account changes", () => {
  it("refuses to change sign-in methods for a revoked session", async () => {
    await revokeButKeepCachedCookies();
    const account = new FormData();
    account.set("providerId", "github");
    account.set("accountId", "1234");
    expect(await removeAccount({}, account)).toEqual({
      success: false,
      message: "Unauthenticated",
    });
    await expect(renamePasskey({ id: "credential", name: "Phone" })).rejects.toThrow(
      "Unauthenticated",
    );
    await expect(deletePasskey({ id: "credential" })).rejects.toThrow("Unauthenticated");
  });

  it("ends admin access together with the session", async () => {
    const admin = await getAdminAuth();
    const first = await admin.api.getSession({ headers: external.headers, returnHeaders: true });
    expect(first.response?.user.id).toBe("owner");
    const issued = first.headers.getSetCookie().map((c) => c.split(";")[0]);
    await revokeAllUserSessions({ userId: "owner" });
    expect(await admin.api.getSession({ headers: headers(issued) })).toBeNull();
  });

  it.each([
    ["Web", getAuth],
    ["Admin", getAdminAuth],
  ] as const)("does not expose Better Auth's own endpoints for them on %s", async (_, of) => {
    const { createdAt } = user;
    const requestHeaders = headers();
    requestHeaders.set("content-type", "application/json");
    for (const path of [
      "update-user",
      "unlink-account",
      "passkey/delete-passkey",
      "passkey/update-passkey",
    ]) {
      const response = await (
        await of()
      ).handler(
        new Request(`http://localhost:3000/api/auth/${path}`, {
          method: "POST",
          headers: requestHeaders,
          body: JSON.stringify({ createdAt: "2001-01-01T00:00:00.000Z" }),
        }),
      );
      expect(response.status, path).toBe(404);
    }
    expect(user.createdAt).toBe(createdAt);
  });

  it("does not trust the request URL when constructing account deletion links", async () => {
    external.headers.set("x-url", "https://attacker.example/dashboard/account/personal-data?a=1");
    expect(await requestAccountDeletion({}, new FormData())).toMatchObject({ success: true });
    const link = emailLink(0);
    expect(`${link.origin}${link.pathname}`).toBe(
      "http://localhost:3000/dashboard/account/personal-data/handle",
    );
    expect([...link.searchParams.keys()]).toEqual(["token", "identifier"]);
  });
});

describe("email-change authorization", () => {
  it("rejects the audited revoked-cookie-cache attack before issuing a link", async () => {
    await revokeButKeepCachedCookies();
    expect(await sendConfirmationEmail({}, changeForm())).toMatchObject({ success: false });
    expect(tokens.size).toBe(0);
    expect(external.confirmationEmail).not.toHaveBeenCalled();
  });

  it("requires the current mailbox before contacting the new mailbox, then completes once", async () => {
    expect(await sendConfirmationEmail({}, changeForm())).toMatchObject({ success: true });
    expect(external.confirmationEmail.mock.calls[0][0].to).toBe("owner@example.com");
    expect(external.confirmationEmail.mock.calls[0][0].body).toContain("new@example.com");
    const first = emailLink(0);
    expect(first.searchParams.get("approval")).toBe("1");
    await expect(confirm(first)).rejects.toThrow(failed);
    expect(user.email).toBe("owner@example.com");
    expect(tokens.size).toBe(1);
    await expect(approve(first)).rejects.toThrow("status=emailVerificationSent");
    expect(external.confirmationEmail.mock.calls[1][0].to).toBe("new@example.com");
    const second = emailLink(1);
    expect(second.searchParams.has("approval")).toBe(false);
    await expect(confirm(second)).rejects.toThrow("status=emailUpdated");
    expect(user.email).toBe("new@example.com");
    expect(user.emailVerified).toBe(true);
    expect(external.stripe).toHaveBeenCalledOnce();
    await expect(confirm(second)).rejects.toThrow(failed);
    expect(external.stripe).toHaveBeenCalledOnce();
  });

  it.each([false, true])(
    "invalidates pending links on session revocation (approved=%s)",
    async (approved) => {
      await sendConfirmationEmail({}, changeForm());
      if (approved)
        await expect(approve(emailLink(0))).rejects.toThrow("status=emailVerificationSent");
      const link = emailLink(approved ? 1 : 0);
      await revokeAllUserSessions({ userId: "owner" });
      expect(tokens.size).toBe(0);
      // A later legitimate login must not revive the old link.
      sessions.set("session-1", {
        id: "session-1",
        token: "session-token-1",
        userId: "owner",
        createdAt: new Date(),
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 30 * 86400000),
      });
      await expect(approved ? confirm(link) : approve(link)).rejects.toThrow(failed);
      expect(user.email).toBe("owner@example.com");
      expect(external.stripe).not.toHaveBeenCalled();
    },
  );

  it("refuses confirmation without a session even after the cookie-cache window", async () => {
    await sendConfirmationEmail({}, changeForm());
    await expect(approve(emailLink(0))).rejects.toThrow("status=emailVerificationSent");
    const link = emailLink(1);
    external.headers = new Headers();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 6 * 60000));
    await expect(confirm(link)).rejects.toThrow(failed);
    expect(user.email).toBe("owner@example.com");
    expect(external.stripe).not.toHaveBeenCalled();
  });

  it("refuses a link when its original mailbox has changed", async () => {
    await sendConfirmationEmail({}, changeForm());
    await expect(approve(emailLink(0))).rejects.toThrow("status=emailVerificationSent");
    user.email = "other-current@example.com";
    await expect(confirm(emailLink(1))).rejects.toThrow(failed);
    expect(user.email).toBe("other-current@example.com");
    expect(external.stripe).not.toHaveBeenCalled();
  });

  it("does not trust the request URL when constructing approval links", async () => {
    external.headers.set("x-url", "https://attacker.example/email");
    await sendConfirmationEmail({}, changeForm());
    expect(emailLink(0).origin).toBe("http://localhost:3000");
  });
});

describe("shared authentication-email limits", () => {
  it.each([
    ["Web", "owner@example.com", signInWithEmailAction],
    ["Web", "unregistered@example.com", signInWithEmailAction],
    ["Admin", "owner@example.com", adminSignIn],
    ["Admin", "unregistered@example.com", adminSignIn],
  ] as const)(
    "sends the same %s sign-in response and applies the same quota for %s",
    async (_, email, action) => {
      for (let i = 0; i < 5; i++) {
        await expect(action({}, form(email))).rejects.toThrow(
          "redirect:/en/account/verify-request",
        );
      }
      expect(await action({}, form(email))).toEqual({
        message: "Too many email requests. Please wait before trying again.",
      });
      expect(db.user.findFirst).not.toHaveBeenCalled();
      expect(external.magicEmail).toHaveBeenCalledTimes(5);
      expect(external.magicEmail).toHaveBeenCalledWith(
        expect.objectContaining({ email }),
        expect.anything(),
      );
    },
  );

  it("blocks the sixth signup Server Action before token creation or email delivery", async () => {
    for (let i = 0; i < 5; i++)
      await expect(signUpWithEmailAction({}, form("recipient@example.com"))).rejects.toThrow(
        "account/verify-request",
      );
    expect(await signUpWithEmailAction({}, form("recipient@example.com"))).toHaveProperty(
      "message",
    );
    expect(external.magicEmail).toHaveBeenCalledTimes(5);
    expect(db.verification.create).toHaveBeenCalledTimes(5);
  });

  it("shares recipient quotas across Web, Admin, HTTP and direct server API calls", async () => {
    const instance = await getAuth();
    const admin = await getAdminAuth();
    for (let i = 0; i < 5; i++) {
      const current = i % 2 ? admin : instance;
      await current.api.signInMagicLink({
        headers: external.headers,
        body: { email: "recipient@example.com", callbackURL: "/en/dashboard" },
      });
    }
    external.headers.set("cf-connecting-ip", "203.0.113.99");
    const requestHeaders = new Headers(external.headers);
    requestHeaders.set("content-type", "application/json");
    const response = await instance.handler(
      new Request("http://localhost:3000/api/auth/sign-in/magic-link", {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({ email: "RECIPIENT@EXAMPLE.COM", callbackURL: "/en/dashboard" }),
      }),
    );
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(external.magicEmail).toHaveBeenCalledTimes(5);
  });

  it.each([
    ["Web", signInWithEmailAction],
    ["Admin", adminSignIn],
  ] as const)("returns a usable error for %s sign-in", async (_, action) => {
    for (let i = 0; i < 5; i++)
      await expect(action({}, form("owner@example.com"))).rejects.toThrow("account/verify-request");
    await expect(action({}, form("owner@example.com"))).resolves.toMatchObject({
      message: "Too many email requests. Please wait before trying again.",
    });
    expect(external.magicEmail).toHaveBeenCalledTimes(5);
  });

  it("keeps the hourly recipient cap when minute windows expire", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (let minute = 0; minute < 4; minute++) {
      external.headers.set("cf-connecting-ip", `203.0.113.${minute + 50}`);
      for (let i = 0; i < 5; i++)
        await expect(signUpWithEmailAction({}, form("recipient@example.com"))).rejects.toThrow(
          "account/verify-request",
        );
      vi.setSystemTime(new Date(Date.now() + 61_000));
    }
    expect(await signUpWithEmailAction({}, form("recipient@example.com"))).toHaveProperty(
      "message",
    );
    expect(external.magicEmail).toHaveBeenCalledTimes(20);
    vi.setSystemTime(new Date(Date.now() + 3600000));
    await expect(signUpWithEmailAction({}, form("recipient@example.com"))).rejects.toThrow(
      "account/verify-request",
    );
  });

  it("does not let one network use up the hour of a recipient", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const send = () => signUpWithEmailAction({}, form("recipient@example.com"));
    for (let sent = 0; sent < 8; sent++) {
      if (sent === 4) vi.setSystemTime(new Date(Date.now() + 61_000));
      await expect(send()).rejects.toThrow("account/verify-request");
    }
    vi.setSystemTime(new Date(Date.now() + 61_000));
    expect(await send()).toHaveProperty("message");

    // The recipient, on another network, can still sign in.
    external.headers.set("cf-connecting-ip", "203.0.113.77");
    await expect(send()).rejects.toThrow("account/verify-request");
  });

  it("ignores spoofed forwarding headers while bounding different recipients by client IP", async () => {
    for (let i = 0; i < 20; i++) {
      external.headers.set("x-forwarded-for", `198.51.100.${i + 1}`);
      await expect(signUpWithEmailAction({}, form(`recipient${i}@example.com`))).rejects.toThrow(
        "account/verify-request",
      );
    }
    expect(await signUpWithEmailAction({}, form("one-more@example.com"))).toHaveProperty("message");
    expect(external.magicEmail).toHaveBeenCalledTimes(20);
  });

  it("normalizes IPv6 representations and addresses within the same /64", async () => {
    for (let i = 0; i < 5; i++) {
      external.headers.set(
        "cf-connecting-ip",
        i % 2 ? "2001:0db8:0000:0001:0:0:0:1" : "2001:db8:0:1::2",
      );
      await expect(signUpWithEmailAction({}, form("recipient@example.com"))).rejects.toThrow(
        "account/verify-request",
      );
    }
    expect(new Set([...counters.keys()].filter((key) => key.startsWith("ip-minute:"))).size).toBe(
      1,
    );
  });

  it("does not send mail when the shared limiter storage fails", async () => {
    db.authEmailRateLimit.findUnique.mockRejectedValue(new Error("rate-limit store unavailable"));
    await expect(signUpWithEmailAction({}, form("recipient@example.com"))).rejects.toThrow(
      "rate-limit store unavailable",
    );
    expect(external.magicEmail).not.toHaveBeenCalled();
    expect(db.verification.create).not.toHaveBeenCalled();
  });
});
