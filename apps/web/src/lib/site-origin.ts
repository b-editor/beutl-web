/**
 * The public origin used to absolutize metadata URLs (OGP/canonical).
 *
 * `METADATA_BASE_URL` wins when set (local development), then the
 * production `PUBLIC_ORIGIN` worker var, then the production origin itself.
 * The last fallback matters: without `metadataBase`, Next/vinext resolves
 * relative OGP paths against whatever host served the build, which once
 * shipped `http://localhost:3000/img/ogp-en.png` to production crawlers.
 */
export function getSiteOrigin(): string {
  const raw =
    process.env.METADATA_BASE_URL || process.env.PUBLIC_ORIGIN || "https://beutl.beditor.net";
  return raw.replace(/\/$/u, "");
}

export function absoluteUrl(path: string): string {
  return new URL(path, `${getSiteOrigin()}/`).toString();
}
