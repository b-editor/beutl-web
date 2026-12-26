import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { sign, verify } from "hono/jwt";
import { setDbProvider } from "@beutl/db";
import { createSessionPrisma, type NativeAppAuthRecord } from "../stubs/session-prisma";

const session = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/lib/better-auth", () => ({ auth: { api: { getSession: session.getSession } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@beutl/i18n", () => ({ getTranslation: async () => ({ t: (key: string) => key }) }));
import { getUserIdFromHeaders } from "../../packages/api/src/api/auth";
import account from "../../packages/api/src/v1/account";
import { issueNativeAuthCodeAction } from "../../apps/web/src/app/[lang]/(auth-flow)/account/native-auth/handler/actions";

const authorization = (): NativeAppAuthRecord => ({
  id: "auth-id",
  sessionId: "native-session",
  userId: "owner",
  code: "one-use-code",
  continueUrl: "http://localhost:43123/callback",
  codeExpires: new Date(Date.now() + 60_000),
});
const post = (path: string, body: unknown) =>
  account.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const exchange = () => post("/code2jwt", { session_id: "native-session", code: "one-use-code" });

describe("native authorization security", () => {
  let store: ReturnType<typeof createSessionPrisma>;
  beforeEach(() => {
    store = createSessionPrisma();
    setDbProvider(async () => store.prisma as never);
    session.getSession
      .mockReset()
      .mockResolvedValue({ user: { id: "owner" }, session: { id: "session" } });
    vi.stubEnv("JWT_SECRET", "local-test-secret");
    vi.stubEnv("JWT_ISSUER", "");
    vi.stubEnv("JWT_AUDIENCE", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    "javascript://localhost/%0Aalert(1)//",
    "file://localhost/callback",
    "https://attacker.example/",
    "http://beutl.beditor.net/callback",
  ])("rejects an unsafe callback before persisting an authorization: %s", async (continue_uri) => {
    expect((await post("/createAuthUri", { continue_uri })).status).toBe(400);
    expect(store.allNativeAppAuth()).toEqual([]);
  });
  it("accepts the desktop loopback callback", async () => {
    expect(
      (await post("/createAuthUri", { continue_uri: authorization().continueUrl })).status,
    ).toBe(200);
    expect(store.allNativeAppAuth()).toHaveLength(1);
  });
  it("limits how many authorizations one network can start", async () => {
    const start = (address: string) =>
      account.request("/createAuthUri", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": address },
        body: JSON.stringify({ continue_uri: authorization().continueUrl }),
      });
    // An IPv6 customer holds a whole /64, so changing the address must not reset the count.
    for (let index = 1; index <= 30; index++)
      expect((await start(`2001:db8::${index}`)).status).toBe(200);

    const refused = await start("2001:db8::ffff");
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(store.allNativeAppAuth()).toHaveLength(30);

    expect((await start("2001:db8:0:1::1")).status).toBe(200);
  });
  it("exchanges the desktop callback code only after consent and only once", async () => {
    const created = await post("/createAuthUri", { continue_uri: authorization().continueUrl });
    expect(created.status).toBe(200);
    const { auth_uri, session_id } = await created.json();
    const identifier = new URL(auth_uri).searchParams.get("identifier")!;
    expect(store.allNativeAppAuth()[0]).toMatchObject({ userId: null, code: null });
    expect((await post("/code2jwt", { session_id, code: "not-issued" })).status).toBe(401);

    const form = new FormData();
    form.set("identifier", identifier);
    form.set("userId", "owner");
    const consent = await issueNativeAuthCodeAction({ status: "idle" }, form);
    expect(consent.status).toBe("ok");
    if (consent.status !== "ok") throw new Error("Consent did not issue a callback");
    const callback = new URL(consent.callbackUrl);
    expect(`${callback.origin}${callback.pathname}`).toBe(authorization().continueUrl);
    const code = callback.searchParams.get("code");
    expect(code).toBeTruthy();

    const exchanged = await post("/code2jwt", { session_id, code });
    expect(exchanged.status).toBe(200);
    const credentials = await exchanged.json();
    const claims = await verify(credentials.token, "local-test-secret", "HS256");
    expect(claims["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier"]).toBe(
      "owner",
    );
    expect(credentials.refresh_token).toEqual(expect.any(String));
    expect(store.allNativeAppAuth()).toEqual([]);
    expect(store.allFamilies()).toHaveLength(1);
    expect((await post("/code2jwt", { session_id, code })).status).toBe(401);
  });
  it("stops accepting an access token as soon as its sign-in is revoked", async () => {
    store.putNativeAppAuth(authorization());
    const issued = await (await exchange()).json();
    expect(store.auditLogs).toEqual([
      expect.objectContaining({
        userId: "owner",
        action: "authjs.signIn",
        details: "client: legacy desktop",
      }),
    ]);
    const refreshed = await (
      await post("/refresh", { token: issued.token, refresh_token: issued.refresh_token })
    ).json();
    const user = ({ token }: { token: string }) =>
      getUserIdFromHeaders(new Headers({ Authorization: `Bearer ${token}` }));
    expect(await user(issued)).toBe("owner");
    expect(await user(refreshed)).toBe("owner");

    store.updateFamily(store.allFamilies()[0].id, { revokedAt: new Date() });
    expect(await user(issued)).toBeNull();
    expect(await user(refreshed)).toBeNull();
  });
  it("has no endpoint that turns an access token into a new sign-in", async () => {
    store.putNativeAppAuth({ ...authorization(), userId: null, code: null, codeExpires: null });
    const token = await sign(
      {
        "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": "owner",
        exp: Math.floor(Date.now() / 1000) + 60,
      },
      "local-test-secret",
    );
    // An access token outlives the revocation of its session, so it must never issue a code.
    const response = await account.request("/handler?identifier=auth-id", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(404);
    expect(store.allNativeAppAuth()[0]).toMatchObject({ userId: null, code: null });
  });
  it("allows only one concurrent exchange and one refresh-token family", async () => {
    store.putNativeAppAuth(authorization());
    const responses = await Promise.all([exchange(), exchange()]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 401]);
    expect(store.allFamilies()).toHaveLength(1);
    expect(store.all()).toHaveLength(1);
    expect(store.allNativeAppAuth()).toHaveLength(0);
    expect((await exchange()).status).toBe(401);
  });
  it("rolls back code consumption if refresh-token creation fails", async () => {
    store.putNativeAppAuth(authorization());
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(store.prisma.nativeRefreshToken, "create").mockRejectedValueOnce(
      new Error("database write failed"),
    );
    expect((await exchange()).status).toBe(500);
    expect(store.allNativeAppAuth()).toHaveLength(1);
    expect(store.allFamilies()).toHaveLength(0);
    expect((await exchange()).status).toBe(200);
  });
  it.each(["expired", "rebound", "changed-code"])(
    "does not consume an authorization changed after its initial read: %s",
    async (change) => {
      store.putNativeAppAuth(authorization());
      const find = store.prisma.nativeAppAuth.findFirst;
      vi.spyOn(store.prisma.nativeAppAuth, "findFirst").mockImplementationOnce(async (query) => {
        const snapshot = await find(query);
        store.putNativeAppAuth({
          ...authorization(),
          ...(change === "expired" ? { codeExpires: new Date(0) } : {}),
          ...(change === "rebound" ? { userId: "other-owner" } : {}),
          ...(change === "changed-code" ? { code: "new-code" } : {}),
        });
        return snapshot;
      });
      expect((await exchange()).status).toBe(401);
      expect(store.allFamilies()).toHaveLength(0);
      expect(store.allNativeAppAuth()).toHaveLength(1);
    },
  );
});
