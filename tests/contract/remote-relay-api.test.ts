import { beforeEach, expect, it, vi } from "vite-plus/test";
import { setDbProvider } from "@beutl/db";
import remote, { readRemotePeer } from "../../packages/api/src/v3/remote";
import { createInMemoryPrisma } from "../stubs/in-memory-prisma";

const auth = vi.hoisted(() => vi.fn());
vi.mock("../../packages/api/src/api/auth", () => ({ getUserId: auth }));
beforeEach(() => {
  auth.mockReset();
  const memory = createInMemoryPrisma();
  setDbProvider(async () => memory.prisma as never);
});

async function devicePoint() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  return new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
}
const base64Url = (bytes: Uint8Array) =>
  Buffer.from(bytes)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");

async function query(overrides: Record<string, string | null> = {}) {
  const values: Record<string, string | null> = {
    role: "host",
    key: base64Url(await devicePoint()),
    name: "Studio Mac",
    platform: "macOS 26.1",
    version: "2.0.0",
    ...overrides,
  };
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== null) params.set(key, value);
  return params;
}

it("addresses a device by the SHA-256 of its public key", async () => {
  const point = await devicePoint();
  const peer = await readRemotePeer(await query({ key: base64Url(point), role: "client" }));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", point));
  expect(peer).toEqual({
    role: "client",
    key: base64Url(point),
    fingerprint: base64Url(digest),
    name: "Studio Mac",
    platform: "macOS 26.1",
    version: "2.0.0",
  });
});

it("refuses devices it cannot address or label", async () => {
  const compressed = await devicePoint();
  compressed[0] = 0x02;
  for (const overrides of [
    { role: "admin" },
    { role: null },
    { key: "short" },
    { key: base64Url(compressed) },
    { name: "" },
    { name: "x".repeat(101) },
    { platform: null },
    { version: "   " },
  ])
    expect(await readRemotePeer(await query(overrides))).toBeNull();
});

it("opens a relay socket only for an authenticated account and forwards just the device", async () => {
  const forward = vi.fn(async () => new Response(null, { status: 204 }));
  const id = { toString: () => "relay" };
  const namespace = { idFromName: vi.fn(() => id), get: () => ({ fetch: forward }) };
  const env = { BEUTL_REMOTE_RELAYS: namespace };
  const url = `https://beutl.test/relay?${await query()}`;
  const upgrade = { headers: { Upgrade: "websocket", Cookie: "secret=1" } };

  auth.mockResolvedValue(null);
  expect((await remote.request(url, upgrade, env)).status).toBe(401);
  auth.mockResolvedValue("account-1");
  expect((await remote.request(url, upgrade, {})).status).toBe(503);
  expect((await remote.request(url, {}, env)).status).toBe(426);
  expect((await remote.request(`https://beutl.test/relay?role=host`, upgrade, env)).status).toBe(
    400,
  );
  expect(forward).not.toHaveBeenCalled();

  expect((await remote.request(url, upgrade, env)).status).toBe(204);
  expect(namespace.idFromName).toHaveBeenCalledWith("account-1");
  const request = forward.mock.calls[0][0] as Request;
  const target = new URL(request.url);
  expect(target.origin).toBe("https://remote-relay.internal");
  expect(target.pathname).toBe("/connect");
  expect(JSON.parse(target.searchParams.get("peer")!)).toMatchObject({
    role: "host",
    name: "Studio Mac",
  });
  // Credentials and cookies stay at the edge.
  expect(request.headers.get("Cookie")).toBeNull();
  expect(request.headers.get("Upgrade")).toBe("websocket");
});

it("issues account-scoped phone preview ICE servers without creating a preview session", async () => {
  const forward = vi.fn(async () =>
    Response.json(
      {
        iceServers: [
          { urls: ["turn:relay.test:3478"], username: "temporary", credential: "secret" },
        ],
      },
      { headers: { "Cache-Control": "no-store" } },
    ),
  );
  const id = { toString: () => "account-scoped" };
  const namespace = { idFromName: vi.fn(() => id), get: () => ({ fetch: forward }) };
  const env = { BEUTL_PREVIEW_SESSIONS: namespace };
  const url = "https://beutl.test/ice-servers";

  auth.mockResolvedValue(null);
  expect((await remote.request(url, { method: "POST" }, env)).status).toBe(401);
  expect(forward).not.toHaveBeenCalled();

  auth.mockResolvedValue("account-1");
  expect((await remote.request(url, { method: "POST" }, {})).status).toBe(503);
  const response = await remote.request(url, { method: "POST" }, env);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(namespace.idFromName).toHaveBeenCalledWith("account-1");
  expect(await response.json()).toEqual({
    iceServers: [{ urls: ["turn:relay.test:3478"], username: "temporary", credential: "secret" }],
  });
  const request = forward.mock.calls[0][0] as Request;
  expect(request.url).toBe("https://preview.internal/turn");
  expect(request.method).toBe("POST");
});
