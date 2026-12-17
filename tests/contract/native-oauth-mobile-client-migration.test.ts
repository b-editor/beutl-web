import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vite-plus/test";

const migration = readFile(
  new URL(
    "../../packages/db/prisma/migrations/20261218000000_native_oauth_mobile_client/migration.sql",
    import.meta.url,
  ),
  "utf8",
);

describe("native OAuth mobile client migration", () => {
  it("registers beutl-mobile with the mobile callback and same native policy", async () => {
    const sql = await migration;
    expect(sql).toContain(`'beutl-mobile', 'beutl-mobile', 'Beutl Mobile'`);
    expect(sql).toContain(`'net.beditor.beutl-mobile:/oauth2/callback'`);
    expect(sql).toContain(`'beutl:desktop', 'offline_access'`);
    expect(sql).toContain(`'authorization_code', 'refresh_token'`);
    expect(sql).toContain(`true, true, false, false`);
    expect(sql).toContain(`ON CONFLICT ("clientId") DO NOTHING`);
    expect(sql).not.toContain(`'beutl-desktop'`);
  });
});
