import { Hono } from "hono";
import {
  deleteRemoteDevice,
  listRemoteDevices,
  normalizeRemoteDeviceName,
  publishRemoteDevice,
  remoteDeviceDisplayName,
  renameRemoteDevice,
  type RemoteDeviceRecord,
} from "@beutl/db";
import { getUserId } from "../api/auth";
import { apiErrorResponse } from "../api/error";
import type { PreviewEnvironment } from "../preview/environment";
import { REMOTE_RELAY_ORIGIN } from "../remote/relay";
import { readRemotePeer } from "../remote/peer";
import remoteFiles from "../remote/files";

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

function publicDevice(device: RemoteDeviceRecord) {
  return {
    role: device.role,
    key: device.publicKey,
    fingerprint: device.fingerprint,
    name: remoteDeviceDisplayName(device),
    platform: device.platform,
    version: device.version,
    createdAt: device.createdAt.toISOString(),
    lastSeenAt: device.lastSeenAt.toISOString(),
  };
}

// The account's published devices, online or not, so that a phone can list desktops it cannot
// reach right now and both sides learn each other's keys ahead of a connection. Beutl Web only
// distributes the keys: the desktop still asks its user before it trusts a phone.
const devices = new Hono<{ Variables: { userId: string } }>()
  .use(async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Vary", "Authorization");
    const userId = await getUserId(c);
    if (!userId) return c.json(await apiErrorResponse("authenticationIsRequired"), 401);
    c.set("userId", userId);
    await next();
  })
  .get("/", async (c) => {
    const list = await listRemoteDevices(c.get("userId"));
    return c.json({ devices: list.map(publicDevice) });
  })
  // Renames a device for this account. The device's own name stays in the record, so later connects
  // still refresh its platform and version without replacing the chosen name.
  .patch("/:fingerprint", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      // A missing or malformed JSON body is the caller's mistake; answer 400.
      return c.json(await apiErrorResponse("invalidRequestBody"), 400);
    }
    const rawName =
      typeof body === "object" && body !== null && "name" in body
        ? (body as { name?: unknown }).name
        : undefined;
    const name = normalizeRemoteDeviceName(rawName);
    if (!name) {
      return c.json(
        await apiErrorResponse("invalidRequestBody", {
          message: "The device name must be 1 to 100 characters without control characters.",
          field: "name",
        }),
        400,
      );
    }
    const device = await renameRemoteDevice(c.get("userId"), c.req.param("fingerprint"), name);
    if (!device) return c.json(await apiErrorResponse("remoteDeviceNotFound"), 404);
    return c.json({ device: publicDevice(device) });
  })
  // Forgets a device, for example a desktop that is gone. This is not a revocation: a device that
  // opens the relay socket again publishes itself again, and its trust is decided on the desktop.
  .delete("/:fingerprint", async (c) => {
    if (!(await deleteRemoteDevice(c.get("userId"), c.req.param("fingerprint"))))
      return c.json(await apiErrorResponse("remoteDeviceNotFound"), 404);
    return c.body(null, 204);
  });

export default new Hono<{ Bindings: RemoteRelayEnvironment & PreviewEnvironment }>()
  .route("/files", remoteFiles)
  // Hands the signed-in account's phone preview a short-lived TURN configuration without
  // creating a desktop preview session, which would end its Mobile Preview sharing.
  .post("/ice-servers", async (c) => {
    const userId = await getUserId(c);
    if (!userId) return c.json({ message: "Authentication is required" }, 401);
    const namespace = c.env?.BEUTL_PREVIEW_SESSIONS;
    if (!namespace) return c.json({ message: "Preview relay is not configured" }, 503);
    const id = namespace.idFromName(userId);
    const response = await namespace
      .get(id)
      .fetch(new Request("https://preview.internal/turn", { method: "POST" }));
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("Vary", "Authorization");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  })
  // One relay per account: a socket reaches only the other devices signed in to the same
  // account. Opening it publishes the device. Do not set headers on the context here; a 101
  // response must pass through unchanged.
  .get("/relay", async (c) => {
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
    const response = await namespace
      .get(namespace.idFromName(userId))
      .fetch(new Request(target, { headers: { Upgrade: "websocket" } }));
    // Only a device the relay took in is published: one it turned away, for example past the
    // online limit, must not push another device out of the account's list. The relay has
    // already replaced the device's earlier socket, so a failed write must not cost it the new one.
    if (response.status === 101) {
      try {
        await publishRemoteDevice(userId, {
          fingerprint: peer.fingerprint,
          publicKey: peer.key,
          role: peer.role,
          name: peer.name,
          platform: peer.platform,
          version: peer.version,
        });
      } catch (error) {
        console.error("Publishing a remote control device failed", { error });
      }
    }
    return response;
  })
  .route("/devices", devices);
