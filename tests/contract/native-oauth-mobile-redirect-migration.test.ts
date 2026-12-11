import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vite-plus/test";

const MOBILE_REDIRECT_URI = "net.beditor.beutl-mobile:/oauth2/callback";

const migration = readFile(
  new URL(
    "../../packages/db/prisma/migrations/20261212000000_native_oauth_mobile_redirect/migration.sql",
    import.meta.url,
  ),
  "utf8",
);

describe("native OAuth mobile redirect migration", () => {
  it("adds the mobile app's redirect URI to the native client once", async () => {
    const sql = await migration;
    expect(sql).toContain(
      `"redirectUris" = array_append("redirectUris", '${MOBILE_REDIRECT_URI}')`,
    );
    expect(sql).toContain(`WHERE "clientId" = 'beutl-desktop'`);
    // Running it again must not register the URI twice.
    expect(sql).toContain(`NOT ('${MOBILE_REDIRECT_URI}' = ANY ("redirectUris"))`);
    // Only the redirect URIs change: no schema change and no other client.
    expect(sql).not.toMatch(/\b(ALTER|CREATE|DROP|DELETE|INSERT)\b/u);
  });

  it("uses a private-use scheme without a host, as RFC 8252 asks of native apps", () => {
    const url = new URL(MOBILE_REDIRECT_URI);
    expect(url.protocol).toBe("net.beditor.beutl-mobile:");
    expect(url.host).toBe("");
    expect(url.pathname).toBe("/oauth2/callback");
  });
});
