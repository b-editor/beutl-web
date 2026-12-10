import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { Hono } from "hono";
import { sign } from "hono/jwt";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  SETTINGS_SYNC_DOCUMENT_LIMIT,
  SETTINGS_SYNC_TEMPLATE_DOCUMENT_LIMIT,
  SETTINGS_SYNC_TEMPLATE_DOCUMENT_PREFIX,
} from "@beutl/core";
import { setDbProvider } from "@beutl/db";
import { v3 } from "@beutl/api/app";

const { Client } = createRequire(new URL("../../apps/web/package.json", import.meta.url))("pg");
const connectionString = process.env.TEST_DATABASE_URL;
const describeWithCockroach = connectionString ? describe : describe.skip;
const JWT_SECRET = "settings-sync-integration-secret";

// The in-memory Prisma stub runs transactions one at a time, so only a real
// database can show that compare-and-set and the document limit hold when two
// writers race.
describeWithCockroach("settings sync on CockroachDB (set TEST_DATABASE_URL to run)", () => {
  const database = `settings_sync_${randomUUID().replaceAll("-", "")}`;
  const app = new Hono().basePath("/api/v3").route("/", v3);
  let admin: PrismaClient;
  let db: PrismaClient;
  let userId: string;

  beforeAll(async () => {
    const url = new URL(connectionString!);
    url.pathname = "/defaultdb";
    admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
    await admin.$executeRawUnsafe(`CREATE DATABASE "${database}"`);
    url.pathname = `/${database}`;

    // Prisma applies migrations with the legacy schema changer, which rejects
    // DDL on a schema-locked table. Production's User table can be locked.
    const sql = new Client({ connectionString: url.toString() });
    await sql.connect();
    try {
      await sql.query("SET use_declarative_schema_changer = off");
      await sql.query('CREATE TABLE "User" ("id" STRING PRIMARY KEY)');
      await sql.query('ALTER TABLE "User" SET (schema_locked = true)');
      const migration = await readFile(
        new URL(
          "../../packages/db/prisma/migrations/20261201000000_settings_sync/migration.sql",
          import.meta.url,
        ),
        "utf8",
      );
      for (const statement of migration.split(";").filter((part) => part.trim())) {
        await sql.query(statement);
      }
    } finally {
      await sql.end();
    }

    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
    setDbProvider(async () => db);
    vi.stubEnv("JWT_SECRET", JWT_SECRET);
    vi.stubEnv("JWT_ISSUER", "");
    vi.stubEnv("JWT_AUDIENCE", "");
  }, 90_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.$disconnect();
    if (admin) {
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${database}" CASCADE`);
      await admin.$disconnect();
    }
  });

  beforeEach(async () => {
    userId = `user-${randomUUID()}`;
    await db.$executeRaw`INSERT INTO "User" ("id") VALUES (${userId})`;
  });

  async function put(name: string, body: object) {
    const token = await sign(
      {
        "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": userId,
        exp: Math.floor(Date.now() / 1_000) + 300,
      },
      JWT_SECRET,
      "HS256",
    );
    return await app.request(`/api/v3/settings-sync/${name}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("opens the locked User table for the migration and locks both tables again", async () => {
    for (const table of ["User", "SettingsSyncDocument"]) {
      const [row] = await db.$queryRawUnsafe<{ create_statement: string }[]>(
        `SHOW CREATE TABLE "${table}"`,
      );
      expect(row.create_statement, table).toContain("schema_locked = true");
    }
  });

  it("accepts exactly one of two writes from the same revision", async () => {
    const created = await put("settings", { baseRevision: null, content: { round: 0 } });
    expect(created.status).toBe(200);
    let { revision } = (await created.json()) as { revision: number };

    for (let round = 1; round <= 5; round++) {
      const results = await Promise.all(
        ["left", "right"].map(async (side) => ({
          side,
          response: await put("settings", { baseRevision: revision, content: { round, side } }),
        })),
      );

      expect(results.map(({ response }) => response.status).sort()).toEqual([200, 409]);
      const winner = results.find(({ response }) => response.status === 200)!;
      const loser = results.find(({ response }) => response.status === 409)!;
      expect(await winner.response.json()).toMatchObject({ revision: revision + 1 });
      expect(await loser.response.json()).toMatchObject({ error_code: "settingsSyncConflict" });
      const stored = await db.settingsSyncDocument.findUniqueOrThrow({
        where: { userId_name: { userId, name: "settings" } },
      });
      expect(stored.revision).toBe(revision + 1);
      expect(JSON.parse(stored.content)).toEqual({ round, side: winner.side });
      revision = stored.revision;
    }
  });

  it("accepts exactly one of two creations of the same document", async () => {
    const results = await Promise.all(
      ["left", "right"].map(async (side) => ({
        side,
        response: await put("keymap", { baseRevision: null, content: { side } }),
      })),
    );

    expect(results.map(({ response }) => response.status).sort()).toEqual([200, 409]);
    const winner = results.find(({ response }) => response.status === 200)!;
    const loser = results.find(({ response }) => response.status === 409)!;
    expect(await loser.response.json()).toMatchObject({ error_code: "settingsSyncConflict" });
    const stored = await db.settingsSyncDocument.findUniqueOrThrow({
      where: { userId_name: { userId, name: "keymap" } },
    });
    expect(stored.revision).toBe(((await winner.response.json()) as { revision: number }).revision);
    expect(JSON.parse(stored.content)).toEqual({ side: winner.side });
  });

  const plain = { limit: SETTINGS_SYNC_DOCUMENT_LIMIT, prefix: "doc-" };
  const template = {
    limit: SETTINGS_SYNC_TEMPLATE_DOCUMENT_LIMIT,
    prefix: SETTINGS_SYNC_TEMPLATE_DOCUMENT_PREFIX,
  };

  it.each([
    ["document", plain, template],
    ["template document", template, plain],
  ])("keeps the %s limit when two creations race for the last slot", async (_kind, raced, full) => {
    // The other kind is at its limit, which must neither count nor block here.
    const names = [
      ...Array.from({ length: raced.limit - 1 }, (_, index) => `${raced.prefix}${index}`),
      ...Array.from({ length: full.limit }, (_, index) => `${full.prefix}${index}`),
    ];
    await db.settingsSyncDocument.createMany({
      data: names.map((name) => ({ userId, name, revision: 1, content: "{}", size: 2 })),
    });

    const responses = await Promise.all(
      ["left", "right"].map((name) =>
        put(`${raced.prefix}${name}`, { baseRevision: null, content: {} }),
      ),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const rejected = responses.find((response) => response.status === 409)!;
    expect(await rejected.json()).toMatchObject({ error_code: "settingsSyncDocumentLimitReached" });
    expect(await db.settingsSyncDocument.count({ where: { userId } })).toBe(
      raced.limit + full.limit,
    );
  });

  it("removes the documents with their user", async () => {
    expect((await put("settings", { baseRevision: null, content: {} })).status).toBe(200);

    await db.$executeRaw`DELETE FROM "User" WHERE "id" = ${userId}`;

    expect(await db.settingsSyncDocument.count({ where: { userId } })).toBe(0);
  });
});
