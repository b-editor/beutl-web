import { REMOTE_RELAY_ORIGIN } from "../../../packages/api/src/remote/relay";
import { readRemotePeer } from "../../../packages/api/src/remote/peer";
import type { RemoteRelayEnvironment } from "../../../packages/api/src/v3/remote";
export { RemoteRelayDurableObject } from "../../../packages/api/src/remote/relay";

// Local fixture only: the account comes from the query instead of the authenticated v3 route.
const remoteFixtureWorker = {
  async fetch(request: Request, env: RemoteRelayEnvironment) {
    const url = new URL(request.url);
    const peer = await readRemotePeer(url.searchParams);
    if (!peer) return new Response(null, { status: 400 });
    const namespace = env.BEUTL_REMOTE_RELAYS!;
    const target = new URL(`${REMOTE_RELAY_ORIGIN}/connect`);
    target.searchParams.set("peer", JSON.stringify(peer));
    const headers: HeadersInit = request.headers.get("Upgrade") ? { Upgrade: "websocket" } : {};
    return namespace
      .get(namespace.idFromName(url.searchParams.get("account") || "account"))
      .fetch(new Request(target, { headers }));
  },
};

export default remoteFixtureWorker;
