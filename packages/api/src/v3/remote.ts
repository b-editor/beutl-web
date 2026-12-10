import { Hono } from "hono";
import { getUserId } from "../api/auth";
import { REMOTE_RELAY_ORIGIN } from "../remote/relay";
import { readRemotePeer } from "../remote/peer";

export { readRemotePeer };

interface RemoteRelayObjectId {
  toString(): string;
}
export interface RemoteRelayEnvironment {
  BEUTL_REMOTE_RELAYS?: {
    idFromName(name: string): RemoteRelayObjectId;
    get(id: RemoteRelayObjectId): { fetch(request: Request): Promise<Response> };
  };
}

// One relay per account: a socket reaches only the other devices signed in to the same account.
// Do not set headers on the context here; a 101 response must pass through unchanged.
export default new Hono<{ Bindings: RemoteRelayEnvironment }>().get("/relay", async (c) => {
  const userId = await getUserId(c);
  if (!userId) return c.json({ message: "Authentication is required" }, 401);
  const namespace = c.env?.BEUTL_REMOTE_RELAYS;
  if (!namespace) return c.json({ message: "Remote control relay is not configured" }, 503);
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket")
    return c.json({ message: "A WebSocket upgrade is required" }, 426);
  const peer = await readRemotePeer(new URL(c.req.url).searchParams);
  if (!peer) return c.json({ message: "Invalid device" }, 400);
  const target = new URL(`${REMOTE_RELAY_ORIGIN}/connect`);
  target.searchParams.set("peer", JSON.stringify(peer));
  return namespace
    .get(namespace.idFromName(userId))
    .fetch(new Request(target, { headers: { Upgrade: "websocket" } }));
});
