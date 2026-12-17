import { afterEach, expect, it, vi } from "vite-plus/test";
import { PreviewSessionDurableObject } from "../../packages/api/src/preview/session";
import type { PreviewTurnEnvironment } from "../../packages/api/src/preview/turn";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function room(env: PreviewTurnEnvironment = {}) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-27T00:00:00Z"));
  const data = new Map<string, any>();
  let alarm: number | undefined;
  const storage = {
    get: vi.fn(async (key: string) => data.get(key)),
    put: vi.fn(async (key: string, value: unknown) => {
      data.set(key, value);
    }),
    delete: vi.fn(async (key: string) => data.delete(key)),
    deleteAll: vi.fn(async () => {
      data.clear();
    }),
    setAlarm: vi.fn(async (value: number) => {
      alarm = value;
    }),
    deleteAlarm: vi.fn(async () => {
      alarm = undefined;
    }),
  };
  const initialization: Promise<unknown>[] = [];
  let host: any = undefined;
  const state = {
    storage,
    acceptWebSocket: vi.fn(),
    getWebSockets: (tag?: string) => (tag !== "viewer" && host ? [host] : []),
    blockConcurrencyWhile: <T>(task: () => Promise<T>) => {
      const result = task();
      initialization.push(result);
      return result;
    },
  };
  const object = new PreviewSessionDurableObject(state, env);
  await Promise.all(initialization);
  expect(storage.get.mock.calls).toEqual([["session"]]); // No rate-limit read on every hibernation wake.
  const response = await object.fetch(
    new Request("https://preview.internal/init", {
      method: "POST",
      body: JSON.stringify({ objectId: "a".repeat(64), origin: "https://preview.test" }),
    }),
  );
  const session = (await response.json()) as { viewerUrl: string; pairingCode: string };
  host = {
    readyState: 1,
    send: vi.fn(),
    close: vi.fn(),
    deserializeAttachment: () => ({ role: "publisher", session: data.get("session")?.id }),
  };
  return { object, storage, data, host, session, alarm: () => alarm };
}

it("writes once per pairing attempt and never writes again for attempts already over the limit", async () => {
  const { object, storage, session } = await room();
  const pair = (code: string) =>
    object.fetch(
      new Request(session.viewerUrl + "api/pair", {
        method: "POST",
        headers: { Origin: "https://preview.test" },
        body: code,
      }),
    );
  storage.put.mockClear();
  expect((await pair(session.pairingCode)).status).toBe(204);
  expect(storage.put).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 9; i++) expect((await pair("wrong")).status).toBe(401);
  expect(storage.put).toHaveBeenCalledTimes(10);
  for (let i = 0; i < 20; i++) expect((await pair(session.pairingCode)).status).toBe(429);
  expect(storage.put).toHaveBeenCalledTimes(10);
  vi.advanceTimersByTime(60_000);
  expect((await pair(session.pairingCode)).status).toBe(204);
  expect(storage.put).toHaveBeenCalledTimes(11);
});

it("retains a live creation limit after a quick stop, then deletes all storage and the alarm", async () => {
  const { object, storage, data, host, alarm } = await room();
  await object.webSocketClose(host);
  expect(data.has("session")).toBe(false);
  expect(data.get("creationLimit").count).toBe(1);
  expect(alarm()).toBe(Date.now() + 60_000);
  vi.advanceTimersByTime(60_000);
  await object.alarm();
  expect(storage.deleteAll).toHaveBeenCalledOnce();
  expect(data.size).toBe(0);
  expect(alarm()).toBeUndefined();
});

it("removes the expiry alarm immediately after a normal stop, without leaving stored rate-limit rows", async () => {
  const { object, data, host, alarm } = await room();
  vi.advanceTimersByTime(60_000);
  await object.webSocketClose(host);
  expect(data.size).toBe(0);
  expect(alarm()).toBeUndefined();
});

it("issues short-lived TURN creds alongside STUN, rate-limited per account without touching the session", async () => {
  const request = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({
      iceServers: [
        { urls: ["turn:relay.test:3478"], username: "temporary", credential: "temporary" },
      ],
    }),
  );
  vi.stubGlobal("fetch", request);
  const { object, storage, data, host } = await room({
    PREVIEW_TURN_KEY_ID: "key-id",
    PREVIEW_TURN_API_TOKEN: "permanent-token",
  });
  storage.put.mockClear();
  const turn = () => object.fetch(new Request("https://preview.internal/turn", { method: "POST" }));

  const first = await turn();
  expect(first.status).toBe(200);
  const payload = await first.json();
  expect(payload).toEqual({
    iceServers: [
      { urls: ["stun:stun.cloudflare.com:3478"] },
      { urls: ["turn:relay.test:3478"], username: "temporary", credential: "temporary" },
    ],
  });
  expect(JSON.stringify(payload)).not.toContain("permanent-token");
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][0]).toContain("/keys/key-id/credentials/");
  expect(request.mock.calls[0][1].headers.Authorization).toBe("Bearer permanent-token");
  expect(data.get("turnLimit").count).toBe(1);
  // Starting a desktop preview session remains independent of the TURN limiter.
  expect(data.get("session")).toBeDefined();
  expect(host.close).not.toHaveBeenCalled();

  for (let i = 0; i < 9; i++) expect((await turn()).status).toBe(200);
  expect(storage.put).toHaveBeenCalledTimes(10);
  for (let i = 0; i < 10; i++) expect((await turn()).status).toBe(429);
  expect(storage.put).toHaveBeenCalledTimes(10);
  vi.advanceTimersByTime(60_000);
  expect((await turn()).status).toBe(200);
  expect(storage.put).toHaveBeenCalledTimes(11);
});

it("reports a TURN provisioning failure without leaking permanent credentials", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("upstream body", { status: 403 })),
  );
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const { object } = await room({
      PREVIEW_TURN_KEY_ID: "key-id",
      PREVIEW_TURN_API_TOKEN: "permanent-token",
    });
    const response = await object.fetch(
      new Request("https://preview.internal/turn", { method: "POST" }),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("permanent-token");
    expect(error).toHaveBeenCalledOnce();
  } finally {
    error.mockRestore();
  }
});
