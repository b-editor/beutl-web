import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { REMOTE_DEVICE_LIMIT, setDbProvider } from "@beutl/db";
import remote from "../../packages/api/src/v3/remote";
import { createInMemoryPrisma } from "../stubs/in-memory-prisma";

const auth = vi.hoisted(() => vi.fn());
vi.mock("../../packages/api/src/api/auth", () => ({ getUserId: auth }));

let memory: ReturnType<typeof createInMemoryPrisma>;
let clock = Date.parse("2026-12-11T00:00:00Z");
beforeEach(() => {
  memory = createInMemoryPrisma();
  setDbProvider(async () => memory.prisma as never);
  auth.mockReset();
  auth.mockResolvedValue("account-1");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(clock);
});
afterEach(() => vi.useRealTimers());

// Each step moves the clock, so the devices are seen in the order they connect.
function tick() {
  clock += 1_000;
  vi.setSystemTime(clock);
}

const base64Url = (bytes: Uint8Array) =>
  Buffer.from(bytes)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");

async function newKey() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const point = new Uint8Array(
    (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer,
  );
  const fingerprint = base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", point)));
  return { key: base64Url(point), fingerprint };
}

// Node's Response refuses 101, so the relay's upgrade is a 200 that reports 101.
function upgraded() {
  const response = new Response(null, { status: 200 });
  Object.defineProperty(response, "status", { value: 101 });
  return response;
}
let relayStatus = 101;
beforeEach(() => {
  relayStatus = 101;
});
const env = {
  BEUTL_REMOTE_RELAYS: {
    idFromName: () => ({ toString: () => "relay" }),
    get: () => ({
      fetch: async () =>
        relayStatus === 101 ? upgraded() : new Response(null, { status: relayStatus }),
    }),
  },
};

async function connect(key: string, labels: Record<string, string> = {}) {
  tick();
  const query = new URLSearchParams({
    role: "host",
    key,
    name: "Studio Mac",
    platform: "macOS 26.1",
    version: "2.0.0",
    ...labels,
  });
  const response = await remote.request(
    `https://beutl.test/relay?${query}`,
    { headers: { Upgrade: "websocket" } },
    env,
  );
  expect(response.status).toBe(101);
}

type Listed = {
  role: string;
  key: string;
  fingerprint: string;
  name: string;
  platform: string;
  version: string;
  createdAt: string;
  lastSeenAt: string;
};

async function list() {
  const response = await remote.request("https://beutl.test/devices");
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return ((await response.json()) as { devices: Listed[] }).devices;
}

it("publishes a device when it opens the relay, and lists it while it is offline", async () => {
  const desktop = await newKey();
  const phone = await newKey();
  await connect(desktop.key);
  await connect(phone.key, { role: "client", name: "iPhone", platform: "iOS 26.2" });

  expect(await list()).toEqual([
    {
      role: "client",
      key: phone.key,
      fingerprint: phone.fingerprint,
      name: "iPhone",
      platform: "iOS 26.2",
      version: "2.0.0",
      createdAt: new Date(clock).toISOString(),
      lastSeenAt: new Date(clock).toISOString(),
    },
    expect.objectContaining({ role: "host", key: desktop.key, fingerprint: desktop.fingerprint }),
  ]);

  auth.mockResolvedValue("account-2");
  expect(await list()).toEqual([]);
});

it("keeps one entry per key and updates its labels when it connects again", async () => {
  const desktop = await newKey();
  await connect(desktop.key);
  const created = new Date(clock).toISOString();
  await connect(desktop.key, { name: "Studio Mac Pro", version: "2.1.0" });

  expect(await list()).toEqual([
    expect.objectContaining({
      fingerprint: desktop.fingerprint,
      name: "Studio Mac Pro",
      version: "2.1.0",
      createdAt: created,
      lastSeenAt: new Date(clock).toISOString(),
    }),
  ]);
});

it("renames a device and keeps the chosen name after the device connects again", async () => {
  const desktop = await newKey();
  await connect(desktop.key);
  const rename = (fingerprint: string, body: string) =>
    remote.request(`https://beutl.test/devices/${fingerprint}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
    });

  const response = await rename(
    desktop.fingerprint,
    JSON.stringify({ name: "  Studio Mac Studio  " }),
  );
  expect(response.status).toBe(200);
  expect(((await response.json()) as { device: Listed }).device).toMatchObject({
    fingerprint: desktop.fingerprint,
    name: "Studio Mac Studio",
  });
  expect(await list()).toEqual([
    expect.objectContaining({ fingerprint: desktop.fingerprint, name: "Studio Mac Studio" }),
  ]);

  // The desktop keeps publishing its own machine name and version on later connects.
  await connect(desktop.key, { name: "Studio Mac Pro", version: "2.1.0" });
  expect(await list()).toEqual([
    expect.objectContaining({
      fingerprint: desktop.fingerprint,
      name: "Studio Mac Studio",
      version: "2.1.0",
    }),
  ]);
});

it("rejects a rename with an invalid name or unknown device", async () => {
  const desktop = await newKey();
  await connect(desktop.key);
  const rename = (fingerprint: string, body: string) =>
    remote.request(`https://beutl.test/devices/${fingerprint}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
    });

  for (const body of [
    JSON.stringify({ name: "   " }),
    JSON.stringify({ name: "x".repeat(101) }),
    JSON.stringify({ name: "Bad\u0007Name" }),
    JSON.stringify({ name: 42 }),
    JSON.stringify({}),
    "not json",
  ]) {
    const response = await rename(desktop.fingerprint, body);
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error_code: string }).error_code).toBe(
      "invalidRequestBody",
    );
  }

  const missing = await rename("c".repeat(43), JSON.stringify({ name: "Missing" }));
  expect(missing.status).toBe(404);
  expect(((await missing.json()) as { error_code: string }).error_code).toBe(
    "remoteDeviceNotFound",
  );
  expect(await list()).toEqual([
    expect.objectContaining({ fingerprint: desktop.fingerprint, name: "Studio Mac" }),
  ]);

  auth.mockResolvedValue("account-2");
  expect((await rename(desktop.fingerprint, JSON.stringify({ name: "Other" }))).status).toBe(404);
});

it("forgets the device seen longest ago once the account is at its limit", async () => {
  const keys = await Promise.all(Array.from({ length: REMOTE_DEVICE_LIMIT + 1 }, () => newKey()));
  for (const { key } of keys.slice(0, REMOTE_DEVICE_LIMIT)) await connect(key);
  // The first device comes back, so the second is now the one seen longest ago.
  await connect(keys[0].key);
  await connect(keys[REMOTE_DEVICE_LIMIT].key);

  const listed = (await list()).map((device) => device.fingerprint);
  expect(listed).toHaveLength(REMOTE_DEVICE_LIMIT);
  expect(listed).toContain(keys[0].fingerprint);
  expect(listed).toContain(keys[REMOTE_DEVICE_LIMIT].fingerprint);
  expect(listed).not.toContain(keys[1].fingerprint);
});

it("deletes only the signed-in account's devices", async () => {
  const desktop = await newKey();
  await connect(desktop.key);
  const remove = () =>
    remote.request(`https://beutl.test/devices/${desktop.fingerprint}`, { method: "DELETE" });

  auth.mockResolvedValue("account-2");
  const missing = await remove();
  expect(missing.status).toBe(404);
  expect(((await missing.json()) as { error_code: string }).error_code).toBe(
    "remoteDeviceNotFound",
  );

  auth.mockResolvedValue("account-1");
  expect((await remove()).status).toBe(204);
  expect(await list()).toEqual([]);
  expect((await remove()).status).toBe(404);
});

it("requires a signed-in account", async () => {
  auth.mockResolvedValue(null);
  expect((await remote.request("https://beutl.test/devices")).status).toBe(401);
  expect((await remote.request("https://beutl.test/devices/x", { method: "DELETE" })).status).toBe(
    401,
  );
  expect(
    (
      await remote.request("https://beutl.test/devices/x", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Other" }),
      })
    ).status,
  ).toBe(401);
});

it("publishes nothing for a relay request it refuses", async () => {
  const desktop = await newKey();
  const query = `role=host&key=${desktop.key}&name=Mac&platform=macOS&version=2.0.0`;
  auth.mockResolvedValue(null);
  await remote.request(
    `https://beutl.test/relay?${query}`,
    { headers: { Upgrade: "websocket" } },
    env,
  );
  auth.mockResolvedValue("account-1");
  await remote.request(`https://beutl.test/relay?${query}`, {}, env);
  await remote.request(
    `https://beutl.test/relay?role=host&key=${desktop.key}`,
    { headers: { Upgrade: "websocket" } },
    env,
  );
  // Past the 16 online devices the relay answers 429; that device must not push another out.
  relayStatus = 429;
  await remote.request(
    `https://beutl.test/relay?${query}`,
    { headers: { Upgrade: "websocket" } },
    env,
  );
  expect(await list()).toEqual([]);
});

it("keeps the new socket when publishing the device fails", async () => {
  const desktop = await newKey();
  setDbProvider(async () => {
    throw new Error("database is down");
  });
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const query = `role=host&key=${desktop.key}&name=Mac&platform=macOS&version=2.0.0`;
  const response = await remote.request(
    `https://beutl.test/relay?${query}`,
    { headers: { Upgrade: "websocket" } },
    env,
  );
  expect(response.status).toBe(101);
  expect(logged).toHaveBeenCalledWith("Publishing a remote control device failed", {
    error: expect.any(Error),
  });
  logged.mockRestore();
});
