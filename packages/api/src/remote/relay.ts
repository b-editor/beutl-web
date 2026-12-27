// Relays Beutl's remote control frames between the desktops and phones of one account.
//
// Every device keeps one WebSocket to this object. A frame names the receiving device by its key
// fingerprint and a connection ID the sender picked, and is forwarded as it is: the frames are
// end-to-end encrypted between the devices (beutl: docs/remote-control/README.md), so the relay
// only routes them and tells each device which others are online.

interface Socket extends WebSocket {
  serializeAttachment(value: Attachment): void;
  deserializeAttachment(): Attachment;
}
// A socket replaced by a newer one of the same device can still read as open until its close
// completes, so it is marked and skipped.
type Attachment = RemotePeer & { replaced?: true; connectedAt?: number };
interface State {
  acceptWebSocket(socket: Socket, tags?: string[]): void;
  getWebSockets(tag?: string): Socket[];
}
declare const WebSocketPair: { new (): { 0: Socket; 1: Socket } };

export type RemoteRole = "host" | "client";
export interface RemotePeer {
  role: RemoteRole;
  // The device's P-256 public key, unpadded base64url of the 65-byte uncompressed point.
  key: string;
  // Unpadded base64url SHA-256 of the point; frames are addressed by it.
  fingerprint: string;
  name: string;
  platform: string;
  version: string;
}

interface RemoteRelayObjectId {
  toString(): string;
}
export interface RemoteRelayEnvironment {
  BEUTL_REMOTE_RELAYS?: {
    idFromName(name: string): RemoteRelayObjectId;
    get(id: RemoteRelayObjectId): { fetch(request: Request): Promise<Response> };
  };
}

export const REMOTE_RELAY_ORIGIN = "https://remote-relay.internal";
// Base64 of a sealed frame plus the routing envelope stays far below this.
export const REMOTE_MESSAGE_LIMIT = 512 * 1024;
// Desktops and phones together, per account.
export const REMOTE_PEER_LIMIT = 16;
// A socket is authenticated only when it connects. Ending it after this long makes the device sign in again, so a
// device removed from the account cannot keep a socket open. Devices reconnect and resume their sessions.
export const REMOTE_SOCKET_LIFETIME_MS = 60 * 60_000;
const CONNECTION_ID = /^[A-Za-z0-9_-]{1,64}$/u;
const FINGERPRINT = /^[A-Za-z0-9_-]{43}$/u;

const json = (value: unknown) => JSON.stringify(value);

export class RemoteRelayDurableObject {
  constructor(private readonly state: State) {}

  private sockets() {
    const now = Date.now();
    return this.state.getWebSockets().filter((socket) => {
      if (socket.readyState !== 1) return false;
      const attachment = socket.deserializeAttachment();
      if (attachment.replaced) return false;
      if (now - (attachment.connectedAt ?? now) < REMOTE_SOCKET_LIFETIME_MS) return true;
      socket.close(4001, "Sign in again");
      return false;
    });
  }

  private send(socket: Socket, message: string) {
    try {
      socket.send(message);
    } catch {
      // The peer can close between the ready-state check and send; drop only that socket.
      socket.close(1011, "Connection lost");
    }
  }

  // Each device learns which other devices of the account are online. Receivers end their
  // connections to a device that left the list.
  private announce() {
    const sockets = this.sockets();
    const peers = sockets.map((socket) => {
      const { replaced: _, connectedAt: __, ...peer } = socket.deserializeAttachment();
      return peer;
    });
    for (const socket of sockets) {
      const self = socket.deserializeAttachment().fingerprint;
      this.send(
        socket,
        json({ type: "peers", peers: peers.filter((peer) => peer.fingerprint !== self) }),
      );
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // Only the authenticated v3 route builds requests for this origin.
    if (url.origin !== REMOTE_RELAY_ORIGIN || url.pathname !== "/connect")
      return new Response(null, { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return new Response(null, { status: 426 });
    const peer = JSON.parse(url.searchParams.get("peer") || "null") as RemotePeer | null;
    if (!peer) return new Response(null, { status: 400 });

    // A device that connects again replaces its earlier socket, such as one a network change left open.
    const sockets = this.sockets();
    const previous = sockets.filter(
      (socket) => socket.deserializeAttachment().fingerprint === peer.fingerprint,
    );
    if (sockets.length - previous.length >= REMOTE_PEER_LIMIT)
      return new Response(null, { status: 429 });
    for (const socket of previous) {
      socket.serializeAttachment({ ...socket.deserializeAttachment(), replaced: true });
      socket.close(4000, "Replaced by a newer connection");
    }

    const pair = new WebSocketPair();
    pair[1].serializeAttachment({ ...peer, connectedAt: Date.now() });
    this.state.acceptWebSocket(pair[1], [peer.role]);
    this.announce();
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
  }

  async webSocketMessage(socket: Socket, message: string | ArrayBuffer): Promise<void> {
    // The limit is in UTF-8 bytes; a string's length counts UTF-16 units, at most one per byte.
    if (
      typeof message !== "string" ||
      message.length > REMOTE_MESSAGE_LIMIT ||
      new TextEncoder().encode(message).length > REMOTE_MESSAGE_LIMIT
    ) {
      this.reject(socket, 1009, "Text messages up to 512 KiB");
      return;
    }
    let envelope: { type?: unknown; to?: unknown; connection?: unknown; frame?: unknown };
    try {
      envelope = JSON.parse(message);
    } catch {
      // Text that is not JSON is the sender's mistake; the close code tells it so.
      this.reject(socket, 1003, "Invalid relay message");
      return;
    }
    if (
      envelope === null ||
      typeof envelope !== "object" ||
      (envelope.type !== "frame" && envelope.type !== "close") ||
      typeof envelope.to !== "string" ||
      !FINGERPRINT.test(envelope.to) ||
      typeof envelope.connection !== "string" ||
      !CONNECTION_ID.test(envelope.connection) ||
      (envelope.type === "frame" && typeof envelope.frame !== "string")
    ) {
      this.reject(socket, 1003, "Invalid relay message");
      return;
    }
    // The sender's identity comes from its socket, never from the message.
    const sender = socket.deserializeAttachment();
    if (!this.sockets().includes(socket)) return;
    const from = sender.fingerprint;
    const target = this.sockets().find(
      (candidate) => candidate.deserializeAttachment().fingerprint === envelope.to,
    );
    if (!target) {
      if (envelope.type === "frame")
        this.send(
          socket,
          json({ type: "unreachable", to: envelope.to, connection: envelope.connection }),
        );
      return;
    }
    this.send(
      target,
      envelope.type === "frame"
        ? json({ type: "frame", from, connection: envelope.connection, frame: envelope.frame })
        : json({ type: "close", from, connection: envelope.connection }),
    );
  }

  // Closes a socket that broke the protocol and tells the others at once, without waiting for the close to finish.
  private reject(socket: Socket, code: number, reason: string) {
    socket.close(code, reason);
    this.announce();
  }

  async webSocketClose(socket: Socket): Promise<void> {
    // The deployed compatibility date predates automatic close replies.
    if (socket.readyState !== 3) socket.close(1000, "Disconnected");
    this.announce();
  }

  async webSocketError(socket: Socket): Promise<void> {
    socket.close(1011, "Connection lost");
    this.announce();
  }
}
