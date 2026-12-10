import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { buildSync } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import WebSocket from "ws";
import { once } from "node:events";

let origin: string;
let mf: Miniflare;
const sockets = new Set<WebSocket>();
const script = buildSync({
  entryPoints: ["tests/fixtures/remote/worker.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "neutral",
}).outputFiles[0].text;

beforeEach(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script,
      compatibilityDate: "2025-04-04",
      durableObjects: {
        BEUTL_REMOTE_RELAYS: { className: "RemoteRelayDurableObject", useSQLite: true },
      },
    }),
  );
  origin = (await mf.ready).origin;
});
afterEach(async () => {
  for (const socket of sockets) socket.terminate();
  sockets.clear();
  await mf.dispose();
});

const base64Url = (bytes: Uint8Array) =>
  Buffer.from(bytes)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");

interface Device {
  socket: WebSocket;
  key: string;
  fingerprint: string;
  received: Record<string, unknown>[];
  closed: Promise<[number, Buffer]>;
  next(type: string, count?: number): Promise<Record<string, unknown>>;
}

async function newKey() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const point = new Uint8Array(
    (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer,
  );
  return {
    key: base64Url(point),
    fingerprint: base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", point))),
  };
}

async function connect(
  role: "host" | "client",
  name: string,
  options: { account?: string; key?: Awaited<ReturnType<typeof newKey>> } = {},
): Promise<Device> {
  const { key, fingerprint } = options.key ?? (await newKey());
  const query = new URLSearchParams({
    role,
    key,
    name,
    platform: role === "host" ? "macOS" : "iOS",
    version: "1.0",
    account: options.account ?? "account",
  });
  const socket = new WebSocket(`${origin.replace(/^http/u, "ws")}/relay?${query}`);
  sockets.add(socket);
  const received: Record<string, unknown>[] = [];
  const waiters: (() => void)[] = [];
  socket.on("message", (data) => {
    received.push(JSON.parse(data.toString()));
    for (const wake of waiters.splice(0)) wake();
  });
  const closed = once(socket, "close") as Promise<[number, Buffer]>;
  await once(socket, "open");
  return {
    socket,
    key,
    fingerprint,
    received,
    closed,
    async next(type, count = 1) {
      const deadline = Date.now() + 5000;
      for (;;) {
        const matches = received.filter((message) => message.type === type);
        if (matches.length >= count) return matches[count - 1];
        if (Date.now() > deadline) throw new Error(`No ${type} message #${count}`);
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
          setTimeout(resolve, 100);
        });
      }
    },
  };
}

const peers = (message: Record<string, unknown>) =>
  (message.peers as { name: string }[]).map((peer) => peer.name).sort();

it("tells each device which others of the account are online", async () => {
  const desktop = await connect("host", "Desktop");
  expect(await desktop.next("peers")).toEqual({ type: "peers", peers: [] });
  const phone = await connect("client", "Phone");
  const seen = await phone.next("peers");
  expect(peers(seen)).toEqual(["Desktop"]);
  expect((seen.peers as Record<string, unknown>[])[0]).toEqual({
    role: "host",
    key: desktop.key,
    fingerprint: desktop.fingerprint,
    name: "Desktop",
    platform: "macOS",
    version: "1.0",
  });
  expect(peers(await desktop.next("peers", 2))).toEqual(["Phone"]);

  // Another account's devices are never listed.
  const stranger = await connect("client", "Stranger", { account: "other" });
  expect(await stranger.next("peers")).toEqual({ type: "peers", peers: [] });

  phone.socket.close();
  expect(await desktop.next("peers", 3)).toEqual({ type: "peers", peers: [] });
});

it("forwards frames by fingerprint and names the real sender", async () => {
  const desktop = await connect("host", "Desktop");
  const phone = await connect("client", "Phone");
  phone.socket.send(
    JSON.stringify({
      type: "frame",
      to: desktop.fingerprint,
      connection: "c1",
      frame: '{"type":"hello"}',
    }),
  );
  expect(await desktop.next("frame")).toEqual({
    type: "frame",
    from: phone.fingerprint,
    connection: "c1",
    frame: '{"type":"hello"}',
  });

  desktop.socket.send(
    JSON.stringify({
      type: "frame",
      to: phone.fingerprint,
      connection: "c1",
      frame: "welcome",
      from: "spoofed",
    }),
  );
  expect(await phone.next("frame")).toEqual({
    type: "frame",
    from: desktop.fingerprint,
    connection: "c1",
    frame: "welcome",
  });

  phone.socket.send(JSON.stringify({ type: "close", to: desktop.fingerprint, connection: "c1" }));
  expect(await desktop.next("close")).toEqual({
    type: "close",
    from: phone.fingerprint,
    connection: "c1",
  });
});

it("reports a frame for a device that is not online", async () => {
  const phone = await connect("client", "Phone");
  const { fingerprint } = await newKey();
  phone.socket.send(
    JSON.stringify({ type: "frame", to: fingerprint, connection: "c9", frame: "x" }),
  );
  expect(await phone.next("unreachable")).toEqual({
    type: "unreachable",
    to: fingerprint,
    connection: "c9",
  });
});

it("does not reach a device of another account", async () => {
  const desktop = await connect("host", "Desktop", { account: "other" });
  const phone = await connect("client", "Phone");
  phone.socket.send(
    JSON.stringify({ type: "frame", to: desktop.fingerprint, connection: "c1", frame: "x" }),
  );
  await phone.next("unreachable");
  expect(desktop.received.filter((message) => message.type === "frame")).toEqual([]);
});

it("replaces a device's earlier socket", async () => {
  const key = await newKey();
  const first = await connect("host", "Desktop", { key });
  const phone = await connect("client", "Phone");
  const second = await connect("host", "Desktop", { key });
  // The relay closes the old socket; Miniflare holds the TCP connection open afterwards, so
  // check the close frame arrived rather than waiting for the close event.
  for (const deadline = Date.now() + 5000; first.socket.readyState === WebSocket.OPEN;) {
    if (Date.now() > deadline) throw new Error("The old socket stayed open");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(peers(await phone.next("peers", 2))).toEqual(["Desktop"]);

  phone.socket.send(
    JSON.stringify({ type: "frame", to: key.fingerprint, connection: "c1", frame: "x" }),
  );
  expect((await second.next("frame")).frame).toBe("x");
  expect(first.received.filter((message) => message.type === "frame")).toEqual([]);
});

it("closes a socket that sends something other than a routing envelope", async () => {
  for (const message of [
    "not json",
    JSON.stringify({ type: "broadcast", to: "a".repeat(43), connection: "c" }),
    JSON.stringify({ type: "frame", to: "short", connection: "c", frame: "x" }),
    JSON.stringify({ type: "frame", to: "a".repeat(43), connection: "bad id!", frame: "x" }),
    JSON.stringify({ type: "frame", to: "a".repeat(43), connection: "c", frame: 1 }),
    "x".repeat(512 * 1024 + 1),
    // Under the limit in UTF-16 units, over it in UTF-8 bytes.
    JSON.stringify({
      type: "frame",
      to: "a".repeat(43),
      connection: "c",
      frame: "€".repeat(200_000),
    }),
  ]) {
    const device = await connect("client", "Phone");
    device.socket.send(message);
    const [code] = await device.closed;
    expect([1003, 1009]).toContain(code);
  }
});

it("limits the devices of one account", async () => {
  for (let i = 0; i < 16; i++) await connect("client", `Phone ${i}`);
  const { key } = await newKey();
  const query = new URLSearchParams({
    role: "client",
    key,
    name: "One more",
    platform: "iOS",
    version: "1",
  });
  const response = await mf.dispatchFetch(`${origin}/relay?${query}`, {
    headers: { Upgrade: "websocket" },
  });
  expect(response.status).toBe(429);
});
