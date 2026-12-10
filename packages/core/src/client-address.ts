/**
 * The address of the client that sent a request, as Cloudflare saw it. Cloudflare overwrites `cf-connecting-ip` on
 * every request it forwards, while `x-real-ip` and `X-Forwarded-For` pass through as the client wrote them, so only
 * the former can be trusted. Null when the request did not come through Cloudflare, as in local development.
 */
export function trustedClientAddress(headers: { get(name: string): string | null }): string | null {
  return headers.get("cf-connecting-ip")?.trim() || null;
}
