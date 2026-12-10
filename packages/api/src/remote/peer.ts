import type { RemotePeer, RemoteRole } from "./relay";

// 65 bytes of an uncompressed P-256 point in unpadded base64url.
const PUBLIC_KEY = /^[A-Za-z0-9_-]{87}$/u;
const LABEL_LIMIT = 100;

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  return Uint8Array.from(atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4)), (c) =>
    c.charCodeAt(0),
  );
}

function encodeBase64Url(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

function label(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length <= LABEL_LIMIT ? trimmed : null;
}

// Reads the device the socket speaks for. The key is not proved here: the devices authenticate
// each other end to end, and the relay only needs a stable address within the account.
export async function readRemotePeer(query: URLSearchParams): Promise<RemotePeer | null> {
  const role = query.get("role");
  const key = query.get("key");
  if ((role !== "host" && role !== "client") || !key || !PUBLIC_KEY.test(key)) return null;
  const point = decodeBase64Url(key);
  if (point.length !== 65 || point[0] !== 0x04) return null;
  const name = label(query.get("name") ?? undefined);
  const platform = label(query.get("platform") ?? undefined);
  const version = label(query.get("version") ?? undefined);
  if (!name || !platform || !version) return null;
  const fingerprint = encodeBase64Url(await crypto.subtle.digest("SHA-256", point));
  return { role: role as RemoteRole, key, fingerprint, name, platform, version };
}
