import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

const requireFromWeb = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { Client } = requireFromWeb("pg");
const requireFromDb = createRequire(new URL("../../packages/db/package.json", import.meta.url));
const execFileAsync = promisify(execFile);
const connectionString = process.env.TEST_DATABASE_URL;
const describeWithCockroach = connectionString ? describe : describe.skip;

const GUARD = "20261223000000_require_settled_ai_billing";
const REMOVAL = "20261223010000_remove_ai_service";

// The columns and constraints of the tables as they were just before, as far
// as the two migrations read or change them.
const BEFORE = `
  CREATE TABLE "BillingOffer" (
    "id" STRING PRIMARY KEY, "kind" STRING NOT NULL, "creditAmount" INT4,
    "recurringInterval" STRING, "recurringIntervalCount" INT4,
    CONSTRAINT "BillingOffer_kind_check" CHECK ("kind" IN ('pro', 'top_up', 'storage')),
    CONSTRAINT "BillingOffer_terms_check" CHECK (
      ("kind" IN ('pro', 'storage') AND "creditAmount" IS NULL AND "recurringInterval" = 'month')
      OR ("kind" = 'top_up' AND "creditAmount" > 0 AND "recurringInterval" IS NULL)
    )
  );
  CREATE TABLE "Subscription" (
    "userId" STRING NOT NULL, "planId" STRING NOT NULL, "stripeSubscriptionId" STRING NOT NULL,
    "status" STRING NOT NULL, "billingOfferId" STRING REFERENCES "BillingOffer"("id") ON DELETE RESTRICT,
    PRIMARY KEY ("userId", "planId")
  );
  CREATE TABLE "SubscriptionGrant" ("id" STRING PRIMARY KEY, "planId" STRING NOT NULL);
  CREATE TABLE "SubscriptionCheckoutAttempt" (
    "userId" STRING NOT NULL, "planId" STRING NOT NULL DEFAULT 'pro', "expiresAt" TIMESTAMP(3) NOT NULL,
    PRIMARY KEY ("userId", "planId")
  );
  CREATE TABLE "StripeCheckoutCleanup" (
    "id" STRING PRIMARY KEY, "kind" STRING NOT NULL, "status" STRING NOT NULL,
    CONSTRAINT "StripeCheckoutCleanup_kind_check" CHECK ("kind" IN ('package', 'pro', 'storage'))
  );
  CREATE TABLE "SubscriptionEntitlementHold" (
    "id" STRING PRIMARY KEY, "stripeSubscriptionId" STRING NOT NULL
  );
  CREATE TABLE "File" (
    "id" STRING PRIMARY KEY, "objectKey" STRING NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL
  );
  CREATE TABLE "AiJob" (
    "id" STRING PRIMARY KEY, "status" STRING NOT NULL,
    "resultFileId" STRING REFERENCES "File"("id") ON DELETE SET NULL
  );
  CREATE TABLE "AiStorageCleanup" (
    "objectKey" STRING PRIMARY KEY, "state" STRING NOT NULL, "aiJobId" STRING,
    "notBefore" TIMESTAMP(3) NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AiStorageCleanup_aiJobId_fkey"
      FOREIGN KEY ("aiJobId") REFERENCES "AiJob"("id") ON DELETE SET NULL
  );
  CREATE TABLE "TopUpCheckoutAttempt" (
    "id" STRING PRIMARY KEY, "status" STRING NOT NULL,
    "billingOfferId" STRING NOT NULL REFERENCES "BillingOffer"("id") ON DELETE RESTRICT
  );
  CREATE TABLE "TopUpDuplicateRefundAttempt" ("id" STRING PRIMARY KEY, "status" STRING NOT NULL);
  CREATE TABLE "TopUpCheckoutResolution" ("id" STRING PRIMARY KEY, "status" STRING NOT NULL);
  CREATE TABLE "CreditAccount" (
    "userId" STRING PRIMARY KEY, "purchasedCredits" DECIMAL(16,6) NOT NULL DEFAULT 0
  );
  CREATE TABLE "CreditTransaction" (
    "id" STRING PRIMARY KEY, "userId" STRING NOT NULL REFERENCES "CreditAccount"("userId"),
    "aiJobId" STRING REFERENCES "AiJob"("id"), "billingOfferId" STRING REFERENCES "BillingOffer"("id")
  );
  CREATE TABLE "StripeCreditReversal" ("id" STRING PRIMARY KEY);
  CREATE TABLE "AiRemoteJobCleanup" ("providerJobId" STRING PRIMARY KEY);
  CREATE TABLE "AiOperationModel" ("operation" STRING PRIMARY KEY);
  CREATE TABLE "AiSetting" ("key" STRING PRIMARY KEY);

  INSERT INTO "BillingOffer" VALUES
    ('offer-pro', 'pro', NULL, 'month', 1),
    ('offer-credits', 'top_up', 500, NULL, NULL),
    ('offer-storage', 'storage', NULL, 'month', 1);
  INSERT INTO "Subscription" VALUES
    ('user', 'pro', 'sub_pro', 'canceled', 'offer-pro'),
    ('user', 'storage', 'sub_storage', 'active', 'offer-storage');
  INSERT INTO "SubscriptionGrant" VALUES ('grant-pro', 'pro'), ('grant-storage', 'storage');
  INSERT INTO "SubscriptionCheckoutAttempt" VALUES
    ('user', 'pro', '2026-11-01'), ('user', 'storage', '2099-01-01');
  INSERT INTO "StripeCheckoutCleanup" VALUES
    ('cleanup-pro', 'pro', 'completed'),
    ('cleanup-storage', 'storage', 'required'),
    ('cleanup-package', 'package', 'required');
  INSERT INTO "SubscriptionEntitlementHold" VALUES
    ('hold-pro', 'sub_pro'), ('hold-storage', 'sub_storage');
  INSERT INTO "File" VALUES
    ('picture', 'ai/images/picture.png', '2026-10-01'),
    ('transcript', 'ai/text/transcript.json', '2026-12-04'),
    ('transcript-came-due', 'ai/text/came-due.json', '2026-11-20'),
    ('upload', 'files/upload.mp4', '2026-10-01');
  INSERT INTO "AiJob" VALUES
    ('job-picture', 'succeeded', 'picture'), ('job-transcript', 'succeeded', 'transcript'),
    ('job-failed', 'failed', NULL);
  INSERT INTO "AiStorageCleanup" VALUES
    ('ai/text/transcript.json', 'cleanup', 'job-transcript', '2027-01-03', '2026-12-04'),
    ('files/deleted.mp4', 'cleanup', NULL, '2026-12-23', '2026-12-23');
  INSERT INTO "TopUpCheckoutAttempt" VALUES
    ('top-up-paid', 'fulfilled', 'offer-credits'), ('top-up-left', 'expired', 'offer-credits');
  INSERT INTO "CreditAccount" VALUES ('user', 0);
  INSERT INTO "CreditTransaction" VALUES
    ('usage', 'user', 'job-picture', NULL), ('purchase', 'user', NULL, 'offer-credits');
`;

describeWithCockroach("removal of the AI service on Cockroach", () => {
  const schema = `ai_removal_${randomUUID().replaceAll("-", "")}`;
  let root: string;
  let client: InstanceType<typeof Client>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "beutl-ai-removal-"));
    client = new Client({ connectionString });
    await client.connect();
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
  });

  afterEach(async () => {
    const { rows } = await client.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = $1",
      [schema],
    );
    for (const { table_name: table } of rows) {
      await client.query(`ALTER TABLE "${schema}"."${table}" SET (schema_locked = false)`);
    }
    await client.query("SET search_path TO public");
    await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    await client.end();
    await rm(root, { recursive: true, force: true });
  });

  async function prisma(...args: string[]) {
    const url = new URL(connectionString!);
    url.searchParams.set("schema", schema);
    const config = join(root, "prisma.config.ts");
    return await execFileAsync(
      process.execPath,
      [requireFromDb.resolve("prisma/build/index.js"), "migrate", ...args, "--config", config],
      { env: { ...process.env, TEST_DATABASE_URL: url.toString() } },
    );
  }

  /** Puts the state before the removal in place, with the two migrations pending. */
  async function prepare(unsettled = "") {
    const migrations = join(root, "migrations");
    await mkdir(join(migrations, "00000000000000_before"), { recursive: true });
    await writeFile(join(migrations, "migration_lock.toml"), 'provider = "cockroachdb"\n');
    await writeFile(
      join(root, "prisma.config.ts"),
      `
      import { defineConfig } from ${JSON.stringify(pathToFileURL(requireFromDb.resolve("prisma/config")).href)};
      export default defineConfig({
        schema: ${JSON.stringify(fileURLToPath(new URL("../../packages/db/prisma/schema.prisma", import.meta.url)))},
        migrations: { path: ${JSON.stringify(migrations)} },
        datasource: { url: process.env.TEST_DATABASE_URL },
      });
      `,
    );
    await writeFile(join(migrations, "00000000000000_before", "migration.sql"), BEFORE);
    const status = await prisma("status").catch((error) => {
      if (!error.stdout) throw error;
      return error;
    });
    // Confirm the CLI targets our empty schema before allowing it to write.
    expect(status.stdout).toContain(`schema "${schema}"`);
    await prisma("deploy");
    if (unsettled) await client.query(unsettled);
    // Production keeps every table locked, so the removal has to unlock them.
    const { rows } = await client.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_name <> '_prisma_migrations'",
      [schema],
    );
    for (const { table_name: table } of rows) {
      await client.query(`ALTER TABLE "${table}" SET (schema_locked = true)`);
    }
    for (const name of [GUARD, REMOVAL]) {
      await cp(
        fileURLToPath(new URL(`../../packages/db/prisma/migrations/${name}`, import.meta.url)),
        join(migrations, name),
        { recursive: true },
      );
    }
  }

  const values = async (sql: string) =>
    (await client.query({ text: sql, rowMode: "array" })).rows.flat();
  const tables = () =>
    values(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = '${schema}' ORDER BY 1`,
    );

  it("stops with nothing deleted until everything paid for is settled", async () => {
    await prepare();
    const before = await tables();
    // One at a time: each of these alone must hold the removal back.
    for (const [message, unsettled, settled] of [
      [
        "AI Pro subscription is still live",
        `UPDATE "Subscription" SET "status" = 'past_due' WHERE "planId" = 'pro'`,
        `UPDATE "Subscription" SET "status" = 'canceled' WHERE "planId" = 'pro'`,
      ],
      [
        "AI Pro checkout is still open",
        `UPDATE "SubscriptionCheckoutAttempt" SET "expiresAt" = '2099-01-01' WHERE "planId" = 'pro'`,
        `UPDATE "SubscriptionCheckoutAttempt" SET "expiresAt" = '2026-11-01' WHERE "planId" = 'pro'`,
      ],
      [
        "still holds purchased AI credits",
        `UPDATE "CreditAccount" SET "purchasedCredits" = 1`,
        `UPDATE "CreditAccount" SET "purchasedCredits" = 0`,
      ],
      [
        "top-up or its refund is not settled",
        `UPDATE "TopUpCheckoutAttempt" SET "status" = 'refund_pending' WHERE "id" = 'top-up-left'`,
        `UPDATE "TopUpCheckoutAttempt" SET "status" = 'refunded' WHERE "id" = 'top-up-left'`,
      ],
      [
        "AI job is still running",
        `UPDATE "AiJob" SET "status" = 'running' WHERE "id" = 'job-failed'`,
        `UPDATE "AiJob" SET "status" = 'failed' WHERE "id" = 'job-failed'`,
      ],
    ]) {
      await client.query(unsettled);
      const refusal = await prisma("deploy").then(
        () => "deployed",
        (error) => `${error.stdout}${error.stderr}`,
      );
      expect(refusal).toContain(message);
      expect(await tables()).toEqual(before);
      expect(await values('SELECT count(*) FROM "Subscription"')).toEqual(["2"]);
      expect(await values('SELECT count(*) FROM "File"')).toEqual(["4"]);

      await client.query(settled);
      await prisma("resolve", "--rolled-back", GUARD);
    }
    await prisma("deploy");
    expect(await tables()).not.toContain("AiJob");
  }, 180_000);

  it("removes only what the AI service owned, and can run again", async () => {
    await prepare();
    await prisma("deploy");

    const expectRemoved = async () => {
      expect(await tables()).toEqual([
        "AiStorageCleanup",
        "BillingOffer",
        "File",
        "StripeCheckoutCleanup",
        "Subscription",
        "SubscriptionCheckoutAttempt",
        "SubscriptionEntitlementHold",
        "SubscriptionGrant",
        "_prisma_migrations",
      ]);
      expect(await values('SELECT "id" FROM "BillingOffer"')).toEqual(["offer-storage"]);
      expect(await values('SELECT "stripeSubscriptionId" FROM "Subscription"')).toEqual([
        "sub_storage",
      ]);
      expect(await values('SELECT "id" FROM "SubscriptionGrant"')).toEqual(["grant-storage"]);
      expect(await values('SELECT "planId" FROM "SubscriptionCheckoutAttempt"')).toEqual([
        "storage",
      ]);
      expect(await values('SELECT "id" FROM "StripeCheckoutCleanup" ORDER BY 1')).toEqual([
        "cleanup-package",
        "cleanup-storage",
      ]);
      expect(await values('SELECT "id" FROM "SubscriptionEntitlementHold"')).toEqual([
        "hold-storage",
      ]);
      // A picture stays in its account. A transcript goes when it is due: the
      // outbox keeps an object while a File owns it, so the File went first.
      expect(await values('SELECT "id" FROM "File" ORDER BY 1')).toEqual(["picture", "upload"]);
      // The outbox of the deployed release drops its row for one that came due
      // before this migration, so that one is due again.
      expect(
        await values(
          `SELECT "objectKey" || ' ' || "notBefore"::DATE::STRING FROM "AiStorageCleanup" ORDER BY 1`,
        ),
      ).toEqual([
        "ai/text/came-due.json 2026-12-20",
        "ai/text/transcript.json 2027-01-03",
        "files/deleted.mp4 2026-12-23",
      ]);
      for (const table of [
        "AiStorageCleanup",
        "BillingOffer",
        "StripeCheckoutCleanup",
        "SubscriptionCheckoutAttempt",
      ]) {
        const [, create] = await values(`SHOW CREATE TABLE "${table}"`);
        expect(create).toContain("schema_locked = true");
      }
    };
    await expectRemoved();

    // Neither the plan nor its credits can be written any more.
    await expect(
      client.query(`INSERT INTO "BillingOffer" VALUES ('late', 'pro', 'month', 1)`),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      client.query(
        `INSERT INTO "SubscriptionCheckoutAttempt" ("userId", "expiresAt") VALUES ('late', '2099-01-01')`,
      ),
    ).rejects.toMatchObject({ code: "23502" });

    // A run that stopped half-way is marked as rolled back and started again.
    await client.query(`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '${REMOVAL}'`);
    await prisma("deploy");
    await expectRemoved();
  }, 120_000);
});
