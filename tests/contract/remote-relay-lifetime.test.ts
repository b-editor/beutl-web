import { expect, it, vi } from "vite-plus/test";
import {
  REMOTE_SOCKET_LIFETIME_MS,
  RemoteRelayDurableObject,
  type RemotePeer,
} from "../../packages/api/src/remote/relay";

type Attachment = RemotePeer & { connectedAt?: number };

function socket(fingerprint: string, connectedAt: number) {
  let attachment: Attachment = {
    role: "client",
    key: "k",
    fingerprint,
    name: fingerprint,
    platform: "iOS",
    version: "1",
    connectedAt,
  };
  return {
    readyState: 1,
    sent: [] as string[],
    send: vi.fn(function (this: { sent: string[] }, message: string) {
      this.sent.push(message);
    }),
    close: vi.fn(function (this: { readyState: number }) {
      this.readyState = 2;
    }),
    serializeAttachment: (value: Attachment) => (attachment = value),
    deserializeAttachment: () => attachment,
  };
}

it("ends a socket past its lifetime so the device must sign in again", async () => {
  const now = Date.now();
  const stale = socket("s".repeat(43), now - REMOTE_SOCKET_LIFETIME_MS - 1);
  const fresh = socket("f".repeat(43), now);
  const sockets = [stale, fresh];
  const relay = new RemoteRelayDurableObject({
    acceptWebSocket: () => {},
    getWebSockets: () => sockets as never,
  });

  await relay.webSocketMessage(
    fresh as never,
    JSON.stringify({
      type: "frame",
      to: stale.deserializeAttachment().fingerprint,
      connection: "c",
      frame: "x",
    }),
  );

  expect(stale.close).toHaveBeenCalledWith(4001, "Sign in again");
  expect(stale.sent).toEqual([]);
  expect(fresh.sent.map((message) => JSON.parse(message).type)).toEqual(["unreachable"]);

  // An expired socket cannot send either.
  stale.readyState = 1;
  await relay.webSocketMessage(
    stale as never,
    JSON.stringify({
      type: "frame",
      to: fresh.deserializeAttachment().fingerprint,
      connection: "c",
      frame: "x",
    }),
  );
  expect(fresh.sent.map((message) => JSON.parse(message).type)).toEqual(["unreachable"]);
});
