import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { strToU8, zipSync } from "fflate";
import { normalizeNugetVersion, requiresNugetSemVer2 } from "@beutl/core";
import { setR2BucketProvider } from "@beutl/api/storage/r2-provider";
import {
  createDevPackage,
  existsPackageName,
  PackageIdentityReservedError,
  createRelease,
  updateRelease,
  ReleaseArtifactLockedError,
  ReleaseIdentityConflictError,
  setReleasePublishedByAdmin,
  setDbProvider,
  packageNameFilter,
  refreshNugetPackageMetadata,
  deleteReleaseWithStorageCleanup,
  updateDevPackageDisplay,
  updateDevPackageDescription,
  updateDevPackageTags,
} from "@beutl/db";
import { classifyNugetReleases, searchNugetPackages } from "../../packages/api/src/nuget/catalog";
import { parseNuspec } from "../../packages/api/src/nuget/archive";
import { authenticateNuget, listNugetTokens } from "../../packages/api/src/nuget/tokens";
import {
  createTrustedPublisherKey,
  deleteTrustedPublisher,
} from "../../packages/api/src/nuget/trusted-publishers";
import nugetApp from "../../packages/api/src/nuget/app";

const connectionString = process.env.TEST_DATABASE_URL;
const suite = connectionString ? describe : describe.skip;

suite("NuGet publication invariants on CockroachDB", () => {
  const database = `nuget_${randomUUID().replaceAll("-", "")}`;
  let admin: PrismaClient, db: PrismaClient;
  let preflight: string, ddl: string;
  beforeAll(async () => {
    const url = new URL(connectionString!);
    url.pathname = "/defaultdb";
    admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
    await admin.$executeRawUnsafe(`CREATE DATABASE "${database}"`);
    url.pathname = `/${database}`;
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
    setDbProvider(async () => db);
    // The pre-integration tables, including both current publication states.
    for (const sql of [
      `CREATE TABLE "User" ("id" STRING PRIMARY KEY)`,
      `CREATE TABLE "File" ("id" STRING PRIMARY KEY, "name" STRING NOT NULL,
        "size" INT8 NOT NULL DEFAULT 4, "mimeType" STRING NOT NULL DEFAULT 'application/octet-stream',
        "objectKey" STRING NOT NULL DEFAULT 'object', "userId" STRING NOT NULL DEFAULT 'owner',
        "sha256" STRING, "visibility" STRING NOT NULL DEFAULT 'DEDICATED', "folderId" STRING,
        "storageMoveLeaseToken" STRING, "storageMoveLeaseUntil" TIMESTAMP(3),
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT current_timestamp(), "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT current_timestamp())`,
      `CREATE TABLE "Package" ("id" STRING PRIMARY KEY, "name" STRING NOT NULL UNIQUE,
        "displayName" STRING, "description" STRING NOT NULL DEFAULT '', "shortDescription" STRING NOT NULL DEFAULT '',
        "published" BOOL NOT NULL DEFAULT true, "webSite" STRING NOT NULL DEFAULT '', "tags" STRING[] NOT NULL DEFAULT '{}',
        "iconFileId" STRING, "userId" STRING NOT NULL DEFAULT 'owner', "interval" STRING,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT current_timestamp(), "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT current_timestamp())`,
      `CREATE TABLE "Release" ("id" STRING PRIMARY KEY, "packageId" STRING NOT NULL REFERENCES "Package" ("id"),
        "version" STRING NOT NULL, "targetVersion" STRING NOT NULL, "title" STRING NOT NULL, "description" STRING NOT NULL,
        "fileId" STRING REFERENCES "File" ("id"), "published" BOOL NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT current_timestamp(), "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT current_timestamp())`,
      `INSERT INTO "File" ("id", "name") VALUES ('original', 'original.nupkg'), ('replacement', 'replacement.nupkg')`,
      `INSERT INTO "Package" ("id", "name") VALUES ('user', 'User.Package'), ('dev', 'Dev.Package')`,
      `INSERT INTO "Release" ("id", "packageId", "version", "targetVersion", "title", "description", "fileId", "published") VALUES
        ('published', 'user', 'v1.0.0+linux-x64', '1.0.0', '', '', 'original', true),
        ('draft', 'dev', '1.0.0', '', '', '', 'original', false)`,
    ])
      await db.$executeRawUnsafe(sql);
    const sql = await readFile(
      new URL(
        "../../packages/db/prisma/migrations/20261013000000_nuget_registry/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    [preflight, ddl] = sql.split("END $$;");
  }, 90000);
  afterAll(async () => {
    await db?.$disconnect();
    if (admin) {
      await admin.$executeRawUnsafe(`DROP DATABASE "${database}" CASCADE`);
      await admin.$disconnect();
    }
  });
  const edit = (id: string, published: boolean, fileId?: string) =>
    updateRelease({
      id,
      published,
      fileId,
      title: "Title",
      description: "Description",
      targetVersion: "1.0.0",
    });
  const draft = (packageId: string, version: string) =>
    createRelease({
      packageId,
      version,
      title: "Title",
      description: "Description",
      targetVersion: "1.0.0",
      published: false,
    });

  it.each(["foo..bar", ".foo", "foo."])(
    "rejects legacy ID %s before schema changes",
    async (name) => {
      await db.$executeRaw`INSERT INTO "Package" ("id", "name") VALUES ('legacy-id', ${name})`;
      try {
        await expect(db.$executeRawUnsafe(`${preflight}END $$;`)).rejects.toThrow(
          "unsupported legacy IDs",
        );
        expect(
          await db.$queryRaw`SELECT column_name FROM information_schema.columns
        WHERE table_name = 'Package' AND column_name = 'audience' AND table_schema = 'public'`,
        ).toEqual([]);
      } finally {
        await db.$executeRaw`DELETE FROM "Package" WHERE "id" = 'legacy-id'`;
      }
    },
  );
  it.each([
    ["1.0.0", true],
    ["v1.0.0+other-build", true],
    ["1.0.0+draft", false],
  ])(
    "rejects colliding legacy version %s (published: %s) before changing schema",
    async (version, published) => {
      await db.$executeRaw`INSERT INTO "Release" ("id", "packageId", "version", "targetVersion", "title", "description", "published")
        VALUES ('collision', 'user', ${version}, '', '', '', ${published})`;
      try {
        await expect(db.$executeRawUnsafe(`${preflight}END $$;`)).rejects.toThrow(
          "duplicate normalized versions",
        );
        const columns = await db.$queryRaw`SELECT column_name FROM information_schema.columns
          WHERE table_name = 'Release' AND column_name = 'nugetVersion' AND table_schema = 'public'`;
        expect(columns).toEqual([]);
      } finally {
        await db.$executeRaw`DELETE FROM "Release" WHERE "id" = 'collision'`;
      }
    },
  );
  it.each([
    "9999999999.1.1",
    "v1.2147483648.0",
    "1.0.2147483648+build",
    "9007199254740991.0.0",
    `1.0.0+${"x".repeat(123)}`,
    "not-a-version",
  ])("rejects unsupported legacy version %s before schema changes", async (version) => {
    await db.$executeRaw`INSERT INTO "Release" ("id", "packageId", "version", "targetVersion", "title", "description", "published")
      VALUES ('unsupported', 'user', ${version}, '', '', '', true)`;
    try {
      await expect(db.$executeRawUnsafe(`${preflight}END $$;`)).rejects.toThrow(
        "unsupported legacy versions",
      );
      expect(
        await db.$queryRaw`SELECT column_name FROM information_schema.columns
        WHERE table_name = 'Release' AND column_name = 'nugetVersion' AND table_schema = 'public'`,
      ).toEqual([]);
    } finally {
      await db.$executeRaw`DELETE FROM "Release" WHERE "id" = 'unsupported'`;
    }
  });
  it.each(["v2147483647.2147483647.2147483647-beta+build", `2.0.0+${"x".repeat(122)}`])(
    "accepts supported legacy version at the boundary: %s",
    async (version) => {
      await db.$executeRaw`INSERT INTO "Release" ("id", "packageId", "version", "targetVersion", "title", "description", "published")
        VALUES ('boundary', 'user', ${version}, '', '', '', false)`;
      try {
        await expect(db.$executeRawUnsafe(`${preflight}END $$;`)).resolves.toBeDefined();
      } finally {
        await db.$executeRaw`DELETE FROM "Release" WHERE "id" = 'boundary'`;
      }
    },
  );
  it("backfills canonical identities and locks only currently published releases", async () => {
    await db.$executeRawUnsafe(`${preflight}END $$;`);
    for (const statement of ddl.split(";").filter((s) => s.trim()))
      await db.$executeRawUnsafe(statement);
    await db.$executeRawUnsafe(
      `UPDATE "Release" SET "nugetMetadata" = '{"version":"1.0.0","dependencyGroups":[{"dependencies":[{"range":"[1.0.0-beta.1,2.0.0)"}]}]}'::JSONB WHERE "id" = 'draft'`,
    );
    const semverMigration = await readFile(
      new URL(
        "../../packages/db/prisma/migrations/20261016000000_nuget_semver_level/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    for (const statement of semverMigration.split(";").filter((s) => s.trim()))
      await db.$executeRawUnsafe(statement);
    const invalidMigration = await readFile(
      new URL(
        "../../packages/db/prisma/migrations/20261016010000_nuget_metadata_invalid/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    for (const statement of invalidMigration.split(";").filter((s) => s.trim()))
      await db.$executeRawUnsafe(statement);
    const trustedPublishingMigration = await readFile(
      new URL(
        "../../packages/db/prisma/migrations/20261228000000_nuget_trusted_publishing/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    for (const statement of trustedPublishingMigration.split(";").filter((s) => s.trim()))
      await db.$executeRawUnsafe(statement);
    const table = await db.$queryRawUnsafe<{ create_statement: string }[]>(
      'SHOW CREATE TABLE "Release"',
    );
    expect(table[0].create_statement).toContain("schema_locked = true");
    await db.$executeRawUnsafe(
      `UPDATE "Package" SET "audience" = 'DEVELOPMENT' WHERE "id" = 'dev'`,
    );
    expect(await db.release.findUniqueOrThrow({ where: { id: "published" } })).toMatchObject({
      artifactLocked: true,
      version: "v1.0.0+linux-x64",
      nugetVersion: "1.0.0",
      nugetSemVer2: true,
      nugetMetadataInvalid: false,
    });
    expect(await db.release.findUniqueOrThrow({ where: { id: "draft" } })).toMatchObject({
      artifactLocked: false,
      nugetVersion: "1.0.0",
      nugetSemVer2: true,
    });
    expect(await db.publishedPackageVersion.count()).toBe(1);
    expect(
      await db.publishedPackageVersion.findUniqueOrThrow({ where: { releaseId: "published" } }),
    ).toMatchObject({ name: "user.package", version: "1.0.0" });
  }, 90000);
  it("isolates SemVer 2 versions and dependency bounds from legacy registration", async () => {
    await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience") VALUES ('registration', 'Registration.Package', 'DEVELOPMENT')`;
    const versions = ["1.0.0", "2.0.0+build", "3.0.0-beta.1", "4.0.0"];
    try {
      for (const [i, version] of versions.entries()) {
        const nuspec = `<package><metadata><id>Registration.Package</id><version>${version}</version><authors>Owner</authors><description>SDK</description>
          ${i === 3 ? '<dependencies><dependency id="Dependency" version="[1.0.0-beta.1,2.0)" /></dependencies>' : ""}</metadata></package>`;
        const r = await draft("registration", version);
        await updateRelease({
          id: r.id,
          title: "SDK",
          description: "SDK",
          targetVersion: "",
          published: true,
          fileId: "original",
          nuget: { metadata: parseNuspec(nuspec), nuspec, readme: null },
        });
      }
      for (const [hive, expected] of [
        ["registration", ["1.0.0", "2.0.0+build", "3.0.0-beta.1", "4.0.0"]],
        ["registration-semver1", ["1.0.0"]],
      ] as const) {
        const base = `https://nuget.test/v3/${hive}/registration.package`;
        const index = await (await nugetApp.request(`${base}/index.json`)).json();
        expect(
          index.items[0].items.map(
            (item: { catalogEntry: { version: string } }) => item.catalogEntry.version,
          ),
        ).toEqual(expected);
        const page = await (await nugetApp.request(`${base}/page/1.0.0/4.0.0.json`)).json();
        expect(
          page.items.map(
            (item: { catalogEntry: { version: string } }) => item.catalogEntry.version,
          ),
        ).toEqual(expected);
        expect((await nugetApp.request(`${base}/1.0.0.json`)).status).toBe(200);
        for (const version of ["2.0.0", "3.0.0-beta.1", "4.0.0"]) {
          expect((await nugetApp.request(`${base}/${version}.json`)).status).toBe(
            hive === "registration" ? 200 : 404,
          );
        }
      }
    } finally {
      await db.release.deleteMany({ where: { packageId: "registration" } });
      await db.package.delete({ where: { id: "registration" } });
    }
  });
  it("classifies legacy flat-container versions and registration leaves before returning them", async () => {
    const name = "Registration.Pages",
      packageId = "registration-pages";
    const broken = new Set([0, 64, 69]);
    const manifest = (version: string) =>
      `<package><metadata><id>${name}</id><version>${version}</version><authors>Owner</authors><description>SDK</description></metadata></package>`;
    const semver2 = zipSync({
      "Library.nuspec": strToU8(
        manifest("1.0.31").replace(
          "</metadata>",
          '<dependencies><dependency id="Dependency" version="[1.0.0-beta.1,2.0)" /></dependencies></metadata>',
        ),
      ),
    });
    const archives = { broken: strToU8("not a ZIP"), semver2 };
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const get = vi.fn(async (key: keyof typeof archives, options) => ({
      arrayBuffer: async () =>
        archives[key].slice(options.range.offset, options.range.offset + options.range.length)
          .buffer,
    }));
    setR2BucketProvider(() => ({ get }) as never);
    await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience") VALUES (${packageId}, ${name}, 'DEVELOPMENT')`;
    for (const [key, bytes] of Object.entries(archives))
      await db.$executeRaw`
      INSERT INTO "File" ("id", "name", "objectKey", "size") VALUES (${`${packageId}-${key}`}, 'legacy.nupkg', ${key}, ${BigInt(bytes.length)})`;
    try {
      await db.release.createMany({
        data: Array.from({ length: 70 }, (_, i) => ({
          id: `${packageId}-${String(i).padStart(2, "0")}`,
          packageId,
          version: `1.0.${i}`,
          nugetVersion: `1.0.${i}`,
          published: true,
          nugetListed: i !== 1,
          title: "",
          description: "",
          targetVersion: "",
          fileId: broken.has(i)
            ? `${packageId}-broken`
            : i === 31
              ? `${packageId}-semver2`
              : "original",
          nugetMetadata:
            broken.has(i) || i === 31 ? Prisma.DbNull : parseNuspec(manifest(`1.0.${i}`)),
        })),
      });
      const flatIndex = "https://nuget.test/v3/package/registration.pages/index.json";
      const expectedFlat = Array.from({ length: 70 }, (_, i) => i)
        .filter((i) => !broken.has(i))
        .map((i) => `1.0.${i}`);
      expect(await (await nugetApp.request(flatIndex)).json()).toEqual({ versions: expectedFlat });
      const flatReads = get.mock.calls.length;
      expect(flatReads).toBeGreaterThan(0);
      expect(await (await nugetApp.request(flatIndex)).json()).toEqual({ versions: expectedFlat });
      expect(get).toHaveBeenCalledTimes(flatReads);
      for (const hive of ["registration-semver1", "registration"]) {
        const expected = Array.from({ length: 70 }, (_, i) => i)
          .filter((i) => !broken.has(i) && (hive === "registration" || i !== 31))
          .map((i) => `1.0.${i}`);
        const indexResponse = await nugetApp.request(
          `https://nuget.test/v3/${hive}/registration.pages/index.json`,
        );
        expect(indexResponse.status).toBe(200);
        const index = await indexResponse.json();
        expect(index.count).toBe(2);
        const versions: string[] = [];
        for (const descriptor of index.items) {
          const response = await nugetApp.request(descriptor["@id"]);
          expect(response.status).toBe(200);
          const page = await response.json();
          const leaves = page.items.map(
            (item: { catalogEntry: { version: string } }) => item.catalogEntry.version,
          );
          expect(page.count).toBe(leaves.length);
          expect(page).toMatchObject({
            count: descriptor.count,
            lower: descriptor.lower,
            upper: descriptor.upper,
          });
          expect(page.lower).toBe(leaves[0]);
          expect(page.upper).toBe(leaves.at(-1));
          expect(page.count).toBeLessThanOrEqual(64);
          versions.push(...leaves);
        }
        expect(versions).toEqual(expected);
      }
      expect(
        await db.release.findUniqueOrThrow({ where: { id: `${packageId}-31` } }),
      ).toMatchObject({ nugetSemVer2: true });
      expect(get).toHaveBeenCalled();
      expect(await db.release.count({ where: { packageId, nugetMetadataInvalid: true } })).toBe(
        broken.size,
      );
      const reads = get.mock.calls.length;
      await nugetApp.request("https://nuget.test/v3/registration/registration.pages/index.json");
      expect(get).toHaveBeenCalledTimes(reads);
    } finally {
      await db.release.deleteMany({ where: { packageId } });
      await db.package.delete({ where: { id: packageId } });
      await db.file.deleteMany({
        where: { id: { in: [`${packageId}-broken`, `${packageId}-semver2`] } },
      });
      errors.mockRestore();
    }
  });
  it.each(["DEVELOPMENT", "USER"] as const)(
    "allows editorial updates only for user packages (%s)",
    async (audience) => {
      const pkg = await createDevPackage({
        name: `Editorial.${audience}`,
        audience,
        userId: "owner",
      });
      try {
        const edits = [
          () =>
            updateDevPackageDisplay({
              packageId: pkg.id,
              displayName: "Editorial",
              shortDescription: "Summary",
            }),
          () =>
            updateDevPackageDescription({
              packageId: pkg.id,
              description: "Editorial description",
            }),
          () => updateDevPackageTags({ packageId: pkg.id, tags: ["editorial"] }),
        ];
        for (const edit of edits) {
          if (audience === "DEVELOPMENT")
            await expect(edit()).rejects.toMatchObject({ code: "P2025" });
          else await expect(edit()).resolves.toMatchObject({ name: pkg.name });
        }
        const stored = await db.package.findUniqueOrThrow({ where: { id: pkg.id } });
        expect(stored).toMatchObject(
          audience === "DEVELOPMENT"
            ? {
                displayName: pkg.displayName,
                shortDescription: pkg.shortDescription,
                description: pkg.description,
                tags: pkg.tags,
              }
            : {
                displayName: "Editorial",
                shortDescription: "Summary",
                description: "Editorial description",
                tags: ["editorial"],
              },
        );
      } finally {
        await db.package.delete({ where: { id: pkg.id } });
      }
    },
  );
  it("keeps stable build metadata in search counts and pagination", async () => {
    for (const [id, version, canonical] of [
      ["A.Build", "1.0.0+linux-x64", "1.0.0"],
      ["B.Preview", "2.0.0-beta+linux-x64", "2.0.0-beta"],
      ["C.Build", "3.0.0+ci-build", "3.0.0"],
    ]) {
      await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience") VALUES (${id}, ${id}, 'DEVELOPMENT')`;
      await db.$executeRaw`INSERT INTO "Release" ("id", "packageId", "version", "nugetVersion", "nugetSemVer2", "targetVersion", "title", "description", "fileId", "published")
        VALUES (${id}, ${id}, ${version}, ${canonical}, true, '', '', '', 'original', true)`;
      await db.release.update({
        where: { id },
        data: {
          nugetMetadata: parseNuspec(
            `<package><metadata><id>${id}</id><version>${version}</version><authors>Owner</authors><description>SDK</description></metadata></package>`,
          ),
        },
      });
    }
    try {
      const stable = await searchNugetPackages({
        prerelease: false,
        audience: "DEVELOPMENT",
        skip: 1,
        take: 1,
      });
      expect(stable.totalHits).toBe(2);
      expect(stable.packages.map((pkg) => pkg.name)).toEqual(["C.Build"]);
      const all = await searchNugetPackages({
        prerelease: true,
        audience: "DEVELOPMENT",
        skip: 1,
        take: 1,
      });
      expect(all.totalHits).toBe(3);
      expect(all.packages.map((pkg) => pkg.name)).toEqual(["B.Preview"]);
      const legacy = await searchNugetPackages({
        prerelease: true,
        semVer2: false,
        audience: "DEVELOPMENT",
        take: 1,
      });
      expect(legacy).toMatchObject({ totalHits: 0, packages: [] });
    } finally {
      await db.release.deleteMany({ where: { id: { in: ["A.Build", "B.Preview", "C.Build"] } } });
      await db.package.deleteMany({ where: { id: { in: ["A.Build", "B.Preview", "C.Build"] } } });
    }
  });
  it("backfills legacy archives outside search requests, resumes storage failures and checks completion", async () => {
    const names = Array.from({ length: 80 }, (_, i) => `Backfill.${String(i).padStart(2, "0")}`);
    const archives = new Map<string, Uint8Array>();
    const reads: string[] = [];
    let unavailable = true;
    const server = createServer((request, response) => {
      const key = new URL(request.url!, "http://localhost").pathname.split("/").at(-1)!;
      reads.push(key);
      if (key === names[2] && unavailable) {
        response.writeHead(403);
        response.end("temporary storage access failure");
        return;
      }
      const bytes = archives.get(key),
        range = /^bytes=(\d+)-(\d+)$/u.exec(request.headers.range ?? "");
      if (!bytes || !range) {
        response.writeHead(404);
        response.end();
        return;
      }
      const part = bytes.slice(Number(range[1]), Number(range[2]) + 1);
      response.writeHead(206, { "content-length": part.length });
      response.end(part);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = new URL(connectionString!);
    url.pathname = `/${database}`;
    const env = {
      ...process.env,
      DATABASE_URL: url.toString(),
      BEUTL_STORAGE_PROVIDER: "s3",
      BEUTL_S3_ENDPOINT: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      BEUTL_S3_BUCKET: "packages",
      BEUTL_S3_ACCESS_KEY_ID: "test",
      BEUTL_S3_SECRET_ACCESS_KEY: "test",
      BEUTL_S3_SESSION_TOKEN: "",
      BEUTL_S3_ALLOW_INSECURE_HTTP: "true",
      BEUTL_S3_FORCE_PATH_STYLE: "true",
    };
    const command = (check = false) =>
      promisify(execFile)(
        process.execPath,
        [
          fileURLToPath(
            new URL("../../apps/nuget-server/scripts/backfill-metadata.mjs", import.meta.url),
          ),
          ...(check ? ["--check"] : []),
        ],
        { env },
      );
    // Keep the command scoped to this test's fixtures in the isolated database.
    const previous = (
      await db.release.findMany({ where: { published: true }, select: { id: true } })
    ).map((r) => r.id);
    await db.release.updateMany({ where: { id: { in: previous } }, data: { published: false } });
    const get = vi.fn();
    setR2BucketProvider(() => ({ get }) as never);
    try {
      for (const [i, name] of names.entries()) {
        const manifest = `<package><metadata><id>${name}</id><version>1.0.0</version><authors>Owner</authors><description>Legacy SDK</description></metadata></package>`;
        const bytes =
          i === 1 ? strToU8("invalid archive") : zipSync({ "Library.nuspec": strToU8(manifest) });
        archives.set(name, bytes);
        await db.$executeRaw`INSERT INTO "File" ("id", "name", "objectKey", "size") VALUES (${name}, 'library.nupkg', ${name}, ${BigInt(bytes.length)})`;
        await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience") VALUES (${name}, ${name}, 'DEVELOPMENT')`;
        await db.release.create({
          data: {
            id: name,
            packageId: name,
            version: "1.0.0",
            nugetVersion: "1.0.0",
            published: true,
            fileId: name,
            title: "",
            description: "",
            targetVersion: "",
            nugetMetadata: i === 0 ? parseNuspec(manifest) : Prisma.DbNull,
          },
        });
      }
      for (const resource of ["search", "autocomplete"]) {
        const result = await (
          await nugetApp.request(`https://nuget.test/v3/${resource}?q=Backfill&take=20`)
        ).json();
        expect(result.totalHits).toBe(1);
        expect(result.data).toHaveLength(1);
      }
      expect(
        await searchNugetPackages({
          audience: "DEVELOPMENT",
          query: "Backfill",
          filterReadable: true,
          skip: 20,
        }),
      ).toMatchObject({ totalHits: 1, packages: [] });
      expect(get).not.toHaveBeenCalled();
      await expect(command(true)).rejects.toMatchObject({
        stdout: expect.stringContaining("79 pending"),
      });
      expect(reads).toEqual([]);
      await expect(command()).rejects.toMatchObject({
        stdout: expect.stringContaining("1 pending, 1 invalid"),
      });
      const beforeRetry = reads.length;
      unavailable = false;
      expect((await command()).stdout).toContain("0 pending, 1 invalid");
      expect(new Set(reads.slice(beforeRetry))).toEqual(new Set([names[2]]));
      const beforeCheck = reads.length;
      expect((await command(true)).stdout).toContain("0 pending, 1 invalid");
      expect(reads).toHaveLength(beforeCheck);
      const result = await searchNugetPackages({
        audience: "DEVELOPMENT",
        query: "Backfill",
        filterReadable: true,
        skip: 20,
        take: 20,
      });
      expect(result.totalHits).toBe(79);
      expect(result.packages.map((pkg) => pkg.name)).toEqual(
        names.filter((_, i) => i !== 1).slice(20, 40),
      );
      expect(get).not.toHaveBeenCalled();
    } finally {
      await db.release.deleteMany({ where: { packageId: { in: names } } });
      await db.package.deleteMany({ where: { id: { in: names } } });
      await db.file.deleteMany({ where: { id: { in: names } } });
      await db.release.updateMany({ where: { id: { in: previous } }, data: { published: true } });
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }, 60000);
  it.each([
    ["search", "semver2", 0],
    ["autocomplete", "semver2", 0],
    ["search", "unreadable", 0],
    ["autocomplete", "unreadable", 0],
    ["search", "semver2", 21],
    ["autocomplete", "semver2", 21],
    ["search", "unreadable", 21],
    ["autocomplete", "unreadable", 21],
    ["store", "unreadable", 0],
    ["store", "unreadable", 21],
  ] as const)(
    "fills %s pages after backfilling a %s legacy package at index %s",
    async (resource, kind, badIndex) => {
      const prefix = `Page.${resource}.${kind}`;
      const names = Array.from({ length: 22 }, (_, i) => `${prefix}.${String(i).padStart(2, "0")}`);
      const manifest = (name: string) =>
        `<package><metadata><id>${name}</id><version>1.0.0</version><authors>Owner</authors><description>Library</description></metadata></package>`;
      const bytes =
        kind === "unreadable"
          ? strToU8("not a ZIP")
          : zipSync({
              "Library.nuspec": strToU8(
                manifest(names[badIndex]).replace(
                  "</metadata>",
                  '<dependencies><dependency id="Dependency" version="[1.0.0-beta.1,2.0)" /></dependencies></metadata>',
                ),
              ),
            });
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const get = vi.fn(async (_key, options) => ({
        arrayBuffer: async () =>
          bytes.slice(options.range.offset, options.range.offset + options.range.length).buffer,
      }));
      setR2BucketProvider(() => ({ get }) as never);
      const packageQueries = vi.spyOn(db.package, "findMany");
      await db.$executeRaw`INSERT INTO "File" ("id", "name", "size") VALUES (${prefix}, 'legacy.nupkg', ${BigInt(bytes.length)})`;
      try {
        for (const [i, name] of names.entries()) {
          await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience") VALUES (${name}, ${name}, 'DEVELOPMENT')`;
          await db.release.create({
            data: {
              id: name,
              packageId: name,
              version: "1.0.0",
              nugetVersion: "1.0.0",
              published: true,
              title: "",
              description: "",
              targetVersion: "",
              fileId: prefix,
              nugetMetadata: i !== badIndex ? parseNuspec(manifest(name)) : Prisma.DbNull,
            },
          });
        }
        if (resource === "store")
          await db.release.create({
            data: {
              packageId: names[10],
              version: "2.0.0",
              nugetVersion: "2.0.0",
              published: true,
              fileId: prefix,
              title: "",
              description: "",
              targetVersion: "",
            },
          });
        await classifyNugetReleases(
          { packageId: { in: names }, published: true, fileId: { not: null } },
          true,
        );
        const readsAfterBackfill = get.mock.calls.length;
        const page = async (skip: number) => {
          const queryCount = packageQueries.mock.calls.length;
          if (resource === "store") {
            const result = await searchNugetPackages({
              query: prefix,
              audience: "DEVELOPMENT",
              skip,
              take: 20,
              filterReadable: true,
            });
            expect(result.totalHits).toBe(21);
            expect(packageQueries).toHaveBeenCalledTimes(queryCount + 1);
            expect(
              result.packages.flatMap((pkg) => pkg.Release).every((r) => r.version === "1.0.0"),
            ).toBe(true);
            return result.packages.map((pkg) => pkg.name);
          }
          const response = await nugetApp.request(
            `https://nuget.test/v3/${resource}?q=${prefix}&take=20&skip=${skip}`,
          );
          expect(response.status).toBe(200);
          const result = await response.json();
          expect(result.totalHits).toBe(21);
          expect(packageQueries).toHaveBeenCalledTimes(queryCount + 1);
          return resource === "search"
            ? result.data.map((item: { id: string }) => item.id)
            : result.data;
        };
        const expected = names.filter((_, i) => i !== badIndex);
        // Exercise direct later-page navigation after the out-of-band backfill,
        // including an incompatible candidate beyond the first page boundary.
        if (badIndex === 0) expect(await page(20)).toEqual(expected.slice(20));
        const first = await page(0),
          last = await page(20);
        expect(first).toHaveLength(20);
        expect([...first, ...last]).toEqual(expected);
        const reads = get.mock.calls.length;
        expect(reads).toBeGreaterThan(0);
        expect(reads).toBe(readsAfterBackfill);
        expect(await page(0)).toEqual(expected.slice(0, 20));
        expect(get).toHaveBeenCalledTimes(reads);
        expect(
          await db.release.findUniqueOrThrow({ where: { id: names[badIndex] } }),
        ).toMatchObject({ nugetMetadataInvalid: kind === "unreadable" });
        if (resource !== "store") {
          const empty = await (
            await nugetApp.request(`https://nuget.test/v3/${resource}?q=${prefix}&take=0`)
          ).json();
          expect(empty).toEqual({ totalHits: 21, data: [] });
        }
      } finally {
        await db.release.deleteMany({ where: { packageId: { in: names } } });
        await db.package.deleteMany({ where: { id: { in: names } } });
        await db.file.delete({ where: { id: prefix } });
        errors.mockRestore();
        packageQueries.mockRestore();
      }
    },
  );
  it("matches autocomplete against IDs only while search also matches nuspec metadata", async () => {
    const names = ["Autocomplete.Alpha", "Autocomplete.Logging.A", "Autocomplete.Logging.B"];
    try {
      for (const name of names) {
        await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience") VALUES (${name}, ${name}, 'DEVELOPMENT')`;
        const nugetMetadata = parseNuspec(
          `<package><metadata><id>${name}</id><version>1.0.0</version><authors>Owner</authors><description>logging</description></metadata></package>`,
        );
        await db.release.create({
          data: {
            packageId: name,
            version: "1.0.0",
            nugetVersion: "1.0.0",
            published: true,
            title: "",
            description: "",
            targetVersion: "",
            fileId: "original",
            nugetMetadata,
          },
        });
      }
      const search = await (
        await nugetApp.request("https://nuget.test/v3/search?q=logging")
      ).json();
      expect(search.data.map((item: { id: string }) => item.id)).toEqual(names);
      const first = await (
        await nugetApp.request("https://nuget.test/v3/autocomplete?q=logging&take=1")
      ).json();
      const second = await (
        await nugetApp.request("https://nuget.test/v3/autocomplete?q=logging&take=1&skip=1")
      ).json();
      expect(first).toEqual({ totalHits: 2, data: [names[1]] });
      expect(second).toEqual({ totalHits: 2, data: [names[2]] });
    } finally {
      await db.release.deleteMany({ where: { packageId: { in: names } } });
      await db.package.deleteMany({ where: { id: { in: names } } });
    }
  });
  it("searches the latest USER nuspec without using or overwriting editable store metadata", async () => {
    const users = ["NuspecSearch.A", "NuspecSearch.C", "NuspecSearch.E"],
      sdk = "NuspecSearch.B";
    const names = [...users, sdk];
    const manifest = (
      name: string,
      version: string,
      word: string,
    ) => `<package><metadata><id>${name}</id><version>${version}</version>
      <authors>Owner</authors><title>${word}Title</title><description>${word}Description</description><tags>${word}Tag</tags></metadata></package>`;
    const legacy = zipSync({
      "Library.nuspec": strToU8(manifest(users[0], "2.0.0", "FreshNuspec")),
    });
    const get = vi.fn(async (_key, options) => ({
      arrayBuffer: async () =>
        legacy.slice(options.range.offset, options.range.offset + options.range.length).buffer,
    }));
    setR2BucketProvider(() => ({ get }) as never);
    await db.$executeRaw`INSERT INTO "File" ("id", "name", "size") VALUES ('nuspec-search', 'legacy.nupkg', ${BigInt(legacy.length)})`;
    try {
      for (const name of names) {
        const audience = name === sdk ? "DEVELOPMENT" : "USER";
        await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience", "displayName", "description", "tags")
          VALUES (${name}, ${name}, ${audience}::"PackageAudience", ${name === sdk ? "FreshNuspecTitle" : "StoreOnlyTitle"},
            ${name === sdk ? "FreshNuspecDescription" : "StoreOnlyDescription"}, ARRAY[${name === sdk ? "FreshNuspecTag" : "StoreOnlyTag"}])`;
        for (const version of ["1.0.0", "2.0.0"]) {
          const word = (version === "2.0.0") !== (name === users[2]) ? "FreshNuspec" : "OldNuspec";
          await db.release.create({
            data: {
              id: `${name}-${version}`,
              packageId: name,
              version,
              nugetVersion: version,
              published: true,
              fileId: "nuspec-search",
              title: "",
              description: "",
              targetVersion: "",
              nugetMetadata:
                name === users[0] && version === "2.0.0"
                  ? Prisma.DbNull
                  : parseNuspec(manifest(name, version, word)),
            },
          });
        }
      }
      await updateDevPackageDisplay({
        packageId: users[0],
        displayName: "EditedStoreTitle",
        shortDescription: "Store summary",
      });
      await updateDevPackageDescription({
        packageId: users[0],
        description: "EditedStoreDescription",
      });
      await updateDevPackageTags({ packageId: users[0], tags: ["EditedStoreTag"] });
      await classifyNugetReleases(
        { packageId: { in: names }, published: true, fileId: { not: null } },
        true,
      );
      const readsAfterBackfill = get.mock.calls.length;
      const search = async (query: string, skip = 0, take = 20, prerelease = false) => {
        const response = await nugetApp.request(
          `https://nuget.test/v3/search?${new URLSearchParams({ q: query, skip: String(skip), take: String(take), prerelease: String(prerelease), semVerLevel: "2.0.0" })}`,
        );
        expect(response.status).toBe(200);
        return response.json();
      };
      for (const query of ["FreshNuspecTitle", "freshnuspecdescription", "FreshNuspecTag"]) {
        const result = await search(query);
        expect(result.totalHits).toBe(3);
        expect(result.data.map((item: { id: string }) => item.id)).toEqual([
          users[0],
          sdk,
          users[1],
        ]);
        expect(
          result.data.every((item: { title: string }) => item.title === "FreshNuspecTitle"),
        ).toBe(true);
      }
      expect(get).toHaveBeenCalled();
      expect(get).toHaveBeenCalledTimes(readsAfterBackfill);
      expect(await search("FreshNuspecTitle", 1, 1)).toMatchObject({
        totalHits: 3,
        data: [{ id: sdk }],
      });
      expect(await search("FreshNuspecTitle", 0, 0)).toEqual({ totalHits: 3, data: [] });
      expect(await search("StoreOnly")).toEqual({ totalHits: 0, data: [] });
      expect(await search("EditedStore")).toEqual({ totalHits: 0, data: [] });
      expect(await search(users[2])).toMatchObject({
        totalHits: 1,
        data: [{ id: users[2], title: "OldNuspecTitle" }],
      });
      const autocomplete = await (
        await nugetApp.request(
          "https://nuget.test/v3/autocomplete?q=FreshNuspecTitle&skip=2&take=1&semVerLevel=2.0.0",
        )
      ).json();
      expect(autocomplete).toEqual({ totalHits: 0, data: [] });
      await db.release.update({ where: { id: `${users[0]}-2.0.0` }, data: { nugetListed: false } });
      expect((await search("FreshNuspecTitle")).totalHits).toBe(2);
      await db.release.update({ where: { id: `${users[0]}-2.0.0` }, data: { nugetListed: true } });
      expect((await search("FreshNuspecTitle")).totalHits).toBe(3);
      const version = "3.0.0-beta.1";
      await db.release.create({
        data: {
          packageId: users[0],
          version,
          nugetVersion: version,
          nugetSemVer2: true,
          published: true,
          fileId: "nuspec-search",
          title: "",
          description: "",
          targetVersion: "",
          nugetMetadata: parseNuspec(manifest(users[0], version, "PreviewNuspec")),
        },
      });
      expect((await search("FreshNuspecTitle")).totalHits).toBe(3);
      expect((await search("FreshNuspecTitle", 0, 20, true)).totalHits).toBe(2);
      expect(
        await db.package.findUniqueOrThrow({
          where: { id: users[0] },
          select: { displayName: true, description: true, tags: true },
        }),
      ).toEqual({
        displayName: "EditedStoreTitle",
        description: "EditedStoreDescription",
        tags: ["EditedStoreTag"],
      });
    } finally {
      await db.release.deleteMany({ where: { packageId: { in: names } } });
      await db.package.deleteMany({ where: { id: { in: names } } });
      await db.file.delete({ where: { id: "nuspec-search" } });
    }
  });
  it.each([
    ["2.0.0-beta.1", false, true, false],
    ["2.0.0+build", false, false, false],
    ["2.0.0", false, false, true],
  ])(
    "searches SDK metadata eligible for the client when latest is %s",
    async (latestVersion, prerelease, semVer2, semVer2Dependency) => {
      const names = ["Eligible.SDK.A", "Eligible.SDK.B"];
      try {
        for (const name of names) {
          await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience", "displayName", "description")
          VALUES (${name}, ${name}, 'DEVELOPMENT', 'NewestOnly', 'NewestOnly')`;
          for (const [version, title] of [
            ["1.0.0", "StableOnly"],
            [latestVersion, "NewestOnly"],
          ]) {
            const nuspec = `<package><metadata><id>${name}</id><version>${version}</version><authors>Owner</authors>
            <title>${title}</title><description>Library</description>${
              version !== "1.0.0" && semVer2Dependency
                ? '<dependencies><dependency id="Dependency" version="[1.0.0-beta.1,2.0)" /></dependencies>'
                : ""
            }</metadata></package>`;
            const metadata = parseNuspec(nuspec);
            await db.release.create({
              data: {
                packageId: name,
                version,
                nugetVersion: normalizeNugetVersion(version),
                nugetSemVer2: requiresNugetSemVer2(version, metadata),
                published: true,
                fileId: "original",
                title: "",
                description: "",
                targetVersion: "",
                nugetMetadata: metadata,
              },
            });
          }
        }
        const options = {
          audience: "DEVELOPMENT" as const,
          prerelease,
          semVer2,
          filterReadable: true,
        };
        const page = await searchNugetPackages({
          ...options,
          query: "StableOnly",
          skip: 1,
          take: 1,
        });
        expect(page.totalHits).toBe(2);
        expect(page.packages.map((pkg) => pkg.name)).toEqual([names[1]]);
        expect(await searchNugetPackages({ ...options, query: "NewestOnly" })).toMatchObject({
          totalHits: 0,
          packages: [],
        });
        const suffix = `prerelease=${prerelease}${semVer2 ? "&semVerLevel=2.0.0" : ""}`;
        const search = await (
          await nugetApp.request(
            `https://nuget.test/v3/search?q=StableOnly&skip=1&take=1&${suffix}`,
          )
        ).json();
        expect(search).toMatchObject({
          totalHits: 2,
          data: [{ id: names[1], version: "1.0.0", title: "StableOnly" }],
        });
        expect(
          await (
            await nugetApp.request(
              `https://nuget.test/v3/autocomplete?q=Eligible.SDK&skip=1&take=1&${suffix}`,
            )
          ).json(),
        ).toEqual({ totalHits: 2, data: [names[1]] });
        expect(
          (
            await searchNugetPackages({
              ...options,
              prerelease: true,
              semVer2: true,
              query: "NewestOnly",
            })
          ).totalHits,
        ).toBe(2);
        expect(
          (
            await searchNugetPackages({
              ...options,
              prerelease: true,
              semVer2: true,
              query: "StableOnly",
            })
          ).totalHits,
        ).toBe(0);
      } finally {
        await db.release.deleteMany({ where: { packageId: { in: names } } });
        await db.package.deleteMany({ where: { id: { in: names } } });
      }
    },
  );
  it.each(["USER", "DEVELOPMENT"] as const)(
    "matches %s tags case-insensitively without changing display or counting old matches",
    async (audience) => {
      const names = ["A", "B", "C"].map((suffix) => `Tag.${audience}.${suffix}`);
      try {
        for (const name of names) {
          await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience") VALUES (${name}, ${name}, ${audience}::"PackageAudience")`;
          for (const version of ["1.0.0", "2.0.0"]) {
            const tag = name === names[2] && version === "2.0.0" ? "Unrelated" : "Logging";
            const nuspec = `<package><metadata><id>${name}</id><version>${version}</version><authors>Owner</authors>
            <description>Library</description><tags>${tag}</tags></metadata></package>`;
            await db.release.create({
              data: {
                packageId: name,
                version,
                nugetVersion: version,
                published: true,
                fileId: "original",
                title: "",
                description: "",
                targetVersion: "",
                nugetMetadata: parseNuspec(nuspec),
              },
            });
          }
        }
        for (const query of ["logging", "LOGGING", "LoGgInG"]) {
          const result = await searchNugetPackages({
            audience,
            query,
            skip: 1,
            take: 1,
            filterReadable: true,
          });
          expect(result.totalHits).toBe(2);
          expect(result.packages.map((pkg) => pkg.name)).toEqual([names[1]]);
          const search = await (
            await nugetApp.request(`https://nuget.test/v3/search?q=${query}&skip=1&take=1`)
          ).json();
          expect(search).toMatchObject({
            totalHits: 2,
            data: [{ id: names[1], tags: ["Logging"] }],
          });
          const autocomplete = await (
            await nugetApp.request(`https://nuget.test/v3/autocomplete?q=${query}&skip=1&take=1`)
          ).json();
          expect(autocomplete).toEqual({ totalHits: 0, data: [] });
        }
      } finally {
        await db.release.deleteMany({ where: { packageId: { in: names } } });
        await db.package.deleteMany({ where: { id: { in: names } } });
      }
    },
  );
  it.each(["USER", "DEVELOPMENT"] as const)(
    "searches %s names and nuspec metadata with literal SQL wildcard characters",
    async (audience) => {
      const names = [
        "0.Literal_value",
        "1.LiteralXvalue",
        "2.LiteralYvalue",
        "3.Title",
        "4.Description",
        "5.Tags",
      ].map((suffix) => `Escapes.${audience}.${suffix}`);
      const terms = ["Literal_value", "Literal%value", "Literal\\value"];
      try {
        for (const [index, name] of names.entries()) {
          await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience") VALUES (${name}, ${name}, ${audience}::"PackageAudience")`;
          for (const version of index === 2 ? ["1.0.0", "2.0.0"] : ["1.0.0"]) {
            const oldMatch = index === 2 && version === "1.0.0";
            const title = index === 3 || oldMatch ? terms.join(" ") : "Library";
            const description =
              index === 4
                ? terms.join(" ")
                : index === 1
                  ? "LiteralXvalue Literalvalue"
                  : "Library";
            const tags = index === 5 ? terms.join(" ") : "";
            const manifest = `<package><metadata><id>${name}</id><version>${version}</version><authors>Owner</authors>
            <title>${title}</title><description>${description}</description><tags>${tags}</tags></metadata></package>`;
            await db.release.create({
              data: {
                packageId: name,
                version,
                nugetVersion: version,
                published: true,
                fileId: "original",
                title: "",
                description: "",
                targetVersion: "",
                nugetMetadata: parseNuspec(manifest),
              },
            });
          }
        }
        for (const term of terms) {
          const query = term.toLowerCase(),
            expected = term.includes("_") ? [names[0], ...names.slice(3)] : names.slice(3);
          const result = await searchNugetPackages({ audience, query, filterReadable: true });
          expect(result.totalHits).toBe(expected.length);
          expect(result.packages.map((pkg) => pkg.name)).toEqual(expected);
          const suffix = new URLSearchParams({ q: query, skip: "1", take: "1" });
          const search = await (
            await nugetApp.request(`https://nuget.test/v3/search?${suffix}`)
          ).json();
          expect(search).toMatchObject({ totalHits: expected.length, data: [{ id: expected[1] }] });
          const autocomplete = await (
            await nugetApp.request(`https://nuget.test/v3/autocomplete?${suffix}`)
          ).json();
          expect(autocomplete).toEqual({ totalHits: term.includes("_") ? 1 : 0, data: [] });
        }
      } finally {
        await db.release.deleteMany({ where: { packageId: { in: names } } });
        await db.package.deleteMany({ where: { id: { in: names } } });
      }
    },
  );
  it("returns only page-sized ID lists for a tag shared by many releases", async () => {
    const names = Array.from(
      { length: 260 },
      (_, index) => `TagVolume.${String(index).padStart(3, "0")}`,
    );
    const raw = vi.spyOn(db, "$queryRaw");
    try {
      await db.$executeRaw(Prisma.sql`INSERT INTO "Package" ("id", "name", "audience") VALUES
        ${Prisma.join(names.map((name) => Prisma.sql`(${name}, ${name}, 'DEVELOPMENT')`))}`);
      await db.release.createMany({
        data: names.flatMap((name) =>
          ["1.0.0", "2.0.0"].map((version) => ({
            packageId: name,
            version,
            nugetVersion: version,
            published: true,
            fileId: "original",
            title: "",
            description: "",
            targetVersion: "",
            nugetMetadata:
              parseNuspec(`<package><metadata><id>${name}</id><version>${version}</version><authors>Owner</authors>
          <description>Library</description><tags>CommonPageTag</tags></metadata></package>`),
          })),
        ),
      });
      for (const [skip, take] of [
        [0, 20],
        [240, 20],
        [260, 20],
        [0, 0],
      ]) {
        raw.mockClear();
        const result = await searchNugetPackages({
          query: "commonpagetag",
          skip,
          take,
          filterReadable: true,
        });
        expect(result.totalHits).toBe(names.length);
        expect(result.packages.map((pkg) => pkg.name)).toEqual(names.slice(skip, skip + take));
        // Neither all matching release IDs nor all package IDs enter Worker memory.
        const page = names.slice(skip, skip + take);
        expect(raw).toHaveBeenCalledTimes(page.length ? 2 : 1);
        expect(await raw.mock.results[0].value).toEqual([
          { totalHits: BigInt(names.length), ids: page },
        ]);
        // The second query names both versions of each package on the page.
        if (page.length) expect(await raw.mock.results[1].value).toHaveLength(page.length * 2);
      }
    } finally {
      raw.mockRestore();
      await db.release.deleteMany({ where: { packageId: { in: names } } });
      await db.package.deleteMany({ where: { id: { in: names } } });
    }
  });
  it("chooses search metadata using NuGet numeric, revision and prerelease ordering in SQL", async () => {
    const pairs = [
      ["1.9.0", "1.10.0"],
      ["1.0.0", "1.0.0.2"],
      ["1.0.0-beta.9", "1.0.0-beta.10"],
      ["1.0.0-beta.10", "1.0.0-beta.10.1"],
      ["1.0.0-9999", "1.0.0-alpha"],
      ["1.0.0-beta-a.2", "1.0.0-beta-a.10"],
      ["1.0.0-beta.10", "1.0.0"],
      ["1.0.0-123456789012345678901234567890", "1.0.0-123456789012345678901234567891"],
    ];
    const names = pairs.map((_, index) => `MetadataOrder.${index}`);
    try {
      for (const [index, name] of names.entries()) {
        await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience") VALUES (${name}, ${name}, 'DEVELOPMENT')`;
        for (const [versionIndex, version] of pairs[index].entries()) {
          const metadata =
            parseNuspec(`<package><metadata><id>${name}</id><version>${version}</version><authors>Owner</authors>
            <title>${versionIndex ? "LatestOrder" : "PreviousOrder"}</title><description>Library</description></metadata></package>`);
          await db.release.create({
            data: {
              packageId: name,
              version,
              nugetVersion: normalizeNugetVersion(version),
              nugetSemVer2: requiresNugetSemVer2(version, metadata),
              published: true,
              fileId: "original",
              title: "",
              description: "",
              targetVersion: "",
              nugetMetadata: metadata,
            },
          });
        }
      }
      const latest = await searchNugetPackages({
        query: "LatestOrder",
        prerelease: true,
        semVer2: true,
      });
      expect(latest.totalHits).toBe(names.length);
      expect(latest.packages.map((pkg) => pkg.name)).toEqual(names);
      expect(
        await searchNugetPackages({ query: "PreviousOrder", prerelease: true, semVer2: true }),
      ).toEqual({ totalHits: 0, packages: [] });
    } finally {
      await db.release.deleteMany({ where: { packageId: { in: names } } });
      await db.package.deleteMany({ where: { id: { in: names } } });
    }
  });
  it("keeps search terms in sync when the highest SDK version is unlisted and relisted", async () => {
    const pkg = await createDevPackage({
      name: "Search.Package",
      audience: "DEVELOPMENT",
      userId: "owner",
    });
    await db.package.update({ where: { id: pkg.id }, data: { published: true } });
    const ids = [];
    for (const [version, description] of [
      ["1.0.0", "Old searchable"],
      ["2.0.0", "New searchable"],
    ]) {
      const r = await draft(pkg.id, version);
      ids.push(r.id);
      const nuspec = `<package><metadata><id>Search.Package</id><version>${version}</version><authors>Author</authors><description>${description}</description></metadata></package>`;
      await updateRelease({
        id: r.id,
        published: true,
        fileId: "original",
        title: "",
        description: "",
        targetVersion: "",
        nuget: { metadata: parseNuspec(nuspec), nuspec, readme: null },
      });
    }
    for (const listed of [false, true]) {
      await db.$transaction(async (tx) => {
        await tx.release.update({ where: { id: ids[1] }, data: { nugetListed: listed } });
        const current = await tx.package.findUniqueOrThrow({
          where: { id: pkg.id },
          include: { Release: { include: { file: true } } },
        });
        await refreshNugetPackageMetadata(tx, current);
      });
      expect(
        (await searchNugetPackages({ query: listed ? "New searchable" : "Old searchable" }))
          .totalHits,
      ).toBe(1);
      expect(
        (await searchNugetPackages({ query: listed ? "Old searchable" : "New searchable" }))
          .totalHits,
      ).toBe(0);
    }
  });
  it("permits replacing a current draft, but publication permanently locks its file", async () => {
    await edit("draft", false, "replacement");
    await edit("draft", true);
    await edit("draft", false);
    await expect(edit("draft", false, "original")).rejects.toBeInstanceOf(
      ReleaseArtifactLockedError,
    );
    expect(await db.release.findUniqueOrThrow({ where: { id: "draft" } })).toMatchObject({
      fileId: "replacement",
      artifactLocked: true,
      published: false,
    });
  });
  it.each(["DEVELOPMENT", "USER"] as const)(
    "keeps %s search metadata consistent after moderation and deletion",
    async (audience) => {
      const packageId = `metadata-${audience}`,
        name = `Metadata.${audience}`;
      await db.$executeRaw`INSERT INTO "Package" ("id", "name", "audience", "displayName", "description", "shortDescription", "tags", "webSite")
      VALUES (${packageId}, ${name}, ${audience}, 'Editorial title', 'Editorial description', 'Editorial summary', ARRAY['editorial'], 'https://editorial.test')`;
      // Exercise metadata transactions independently of the separately tested storage cleanup.
      await db.$executeRaw`INSERT INTO "File" ("id", "name", "userId") VALUES (${packageId}, 'sdk.nupkg', 'artifact-owner')`;
      const editorial = {
        displayName: "Editorial title",
        description: "Editorial description",
        shortDescription: "Editorial summary",
        tags: ["editorial"],
        webSite: "https://editorial.test",
      };
      const ids = [];
      for (const [version, word] of [
        ["1.0.0", "previous"],
        ["2.0.0", "latest"],
      ]) {
        const nuspec = `<package><metadata><id>${name}</id><version>${version}</version><authors>Owner</authors><title>${word}</title>
        <description>${word} description</description><summary>${word} summary</summary><tags>${word}</tags><projectUrl>https://${word}.test</projectUrl></metadata></package>`;
        const release = await draft(packageId, version);
        await updateRelease({
          id: release.id,
          published: false,
          fileId: packageId,
          title: "",
          description: "",
          targetVersion: "",
          nuget: { metadata: parseNuspec(nuspec), nuspec, readme: null },
        });
        ids.push(release.id);
        await setReleasePublishedByAdmin({ releaseId: release.id, published: true });
      }
      const check = async (word?: string) => {
        const expected =
          audience === "USER"
            ? editorial
            : word
              ? {
                  displayName: word,
                  description: `${word} description`,
                  shortDescription: `${word} summary`,
                  tags: [word],
                  webSite: `https://${word}.test`,
                }
              : { displayName: null, description: "", shortDescription: "", tags: [], webSite: "" };
        expect(await db.package.findUniqueOrThrow({ where: { id: packageId } })).toMatchObject(
          expected,
        );
        if (audience === "DEVELOPMENT") {
          for (const query of ["latest", "previous"]) {
            const result = await searchNugetPackages({ query });
            expect(result.packages.some((pkg) => pkg.id === packageId)).toBe(query === word);
          }
        }
      };
      await check("latest");
      await expect(
        db.$transaction(async (tx) => {
          await setReleasePublishedByAdmin({ releaseId: ids[1], published: false, prisma: tx });
          throw new Error("Rollback visibility change");
        }),
      ).rejects.toThrow("Rollback visibility change");
      expect((await db.release.findUniqueOrThrow({ where: { id: ids[1] } })).published).toBe(true);
      await check("latest");
      await setReleasePublishedByAdmin({ releaseId: ids[1], published: false });
      await check("previous");
      await setReleasePublishedByAdmin({ releaseId: ids[1], published: true });
      await check("latest");
      await expect(
        db.$transaction(async (tx) => {
          await deleteReleaseWithStorageCleanup({ id: ids[1], userId: "owner", prisma: tx });
          throw new Error("Rollback deletion");
        }),
      ).rejects.toThrow("Rollback deletion");
      expect(await db.release.findUnique({ where: { id: ids[1] } })).not.toBeNull();
      await check("latest");
      await deleteReleaseWithStorageCleanup({ id: ids[1], userId: "owner" });
      await check("previous");
      await deleteReleaseWithStorageCleanup({ id: ids[0], userId: "owner" });
      await check();
    },
  );
  it("locks admin publications and preserves editorial updates", async () => {
    const r = await draft("dev", "2.0.0");
    await edit(r.id, false, "original");
    expect(await setReleasePublishedByAdmin({ releaseId: r.id, published: true })).toMatchObject({
      changed: false,
      requiresUpload: true,
    });
    expect(await db.release.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({
      artifactLocked: false,
      published: false,
      nugetMetadata: null,
    });
    expect(
      await db.publishedPackageVersion.findUnique({
        where: { name_version: { name: "dev.package", version: "2.0.0" } },
      }),
    ).toBeNull();
    // A validated replacement remains editable and can then be published.
    const nuspec =
      "<package><metadata><id>Dev.Package</id><version>2.0.0</version><authors>Owner</authors><description>Library</description></metadata></package>";
    await updateRelease({
      id: r.id,
      published: false,
      fileId: "replacement",
      title: "Title",
      description: "Description",
      targetVersion: "1.0.0",
      nuget: { metadata: parseNuspec(nuspec), nuspec, readme: null },
    });
    expect(await setReleasePublishedByAdmin({ releaseId: r.id, published: true })).toMatchObject({
      changed: true,
    });
    await setReleasePublishedByAdmin({ releaseId: r.id, published: false });
    await expect(edit(r.id, false, "original")).rejects.toBeInstanceOf(ReleaseArtifactLockedError);
    await expect(edit(r.id, false)).resolves.toMatchObject({
      title: "Title",
      artifactLocked: true,
    });
  });
  it("lists only the owner's unexpired, non-revoked NuGet keys", async () => {
    const owner = "token-owner",
      other = "other-token-owner";
    await db.$executeRaw`INSERT INTO "User" ("id") VALUES (${owner}), (${other})`;
    const now = new Date(),
      future = new Date(now.getTime() + 86400000);
    const rows = [
      { id: "active-token", userId: owner, expiresAt: future, revokedAt: null },
      {
        id: "expired-token",
        userId: owner,
        expiresAt: new Date(now.getTime() - 86400000),
        revokedAt: null,
      },
      { id: "boundary-token", userId: owner, expiresAt: now, revokedAt: null },
      { id: "revoked-token", userId: owner, expiresAt: future, revokedAt: now },
      { id: "other-token", userId: other, expiresAt: future, revokedAt: null },
    ];
    try {
      await db.nugetToken.createMany({
        data: rows.map((row) => ({ ...row, name: row.id, tokenHash: row.id, hint: "secret" })),
      });
      const result = await listNugetTokens(owner);
      expect(result.map((token) => token.id)).toEqual(["active-token"]);
      expect(result[0]).not.toHaveProperty("tokenHash");
    } finally {
      await db.nugetToken.deleteMany({ where: { userId: { in: [owner, other] } } });
      await db.$executeRaw`DELETE FROM "User" WHERE "id" IN (${owner}, ${other})`;
    }
  });
  it("confirms a repository once and exchanges each workflow token once", async () => {
    const userId = "trusted-owner";
    await db.$executeRaw`INSERT INTO "User" ("id") VALUES (${userId})`;
    const claims = {
      exp: 0,
      jti: "run-1",
      event_name: "push",
      repository: "Owner/Library",
      repository_id: "1",
      repository_owner_id: "2",
      job_workflow_ref: "Owner/Library/.github/workflows/release.yml@refs/heads/main",
    };
    const audited = vi.fn(async () => {});
    try {
      const { id } = await db.nugetTrustedPublisher.create({
        data: {
          userId,
          repositoryOwner: "owner",
          repository: "library",
          workflow: "release.yml",
          packageIds: ["Library"],
        },
      });
      // Another repository that took the name races the first exchange. One of them is confirmed.
      const other = { ...claims, jti: "run-2", repository_id: "3", repository_owner_id: "4" };
      const issued = await Promise.all(
        [claims, other].map((each) => createTrustedPublisherKey(id, each, audited)),
      );
      expect(issued.filter(Boolean)).toHaveLength(1);
      const confirmed = issued[0] ? claims : other;
      const { secret } = issued.find(Boolean)!;
      expect(await authenticateNuget(new Headers({ "X-NuGet-ApiKey": secret }))).toEqual({
        userId,
        canPush: true,
        packageIds: ["Library"],
      });
      expect(await db.nugetTrustedPublisher.findUniqueOrThrow({ where: { id } })).toMatchObject({
        repositoryId: confirmed.repository_id,
        repositoryOwnerId: confirmed.repository_owner_id,
      });

      await expect(createTrustedPublisherKey(id, confirmed, audited)).rejects.toThrow(
        "already exchanged",
      );
      const replays = await Promise.allSettled(
        [1, 2].map(() => createTrustedPublisherKey(id, { ...confirmed, jti: "run-3" }, audited)),
      );
      expect(replays.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(await db.nugetToken.count({ where: { trustedPublisherId: id } })).toBe(2);
      expect(await listNugetTokens(userId)).toEqual([]);

      expect(await deleteTrustedPublisher(db, "someone-else", id)).toBe(false);
      expect(await deleteTrustedPublisher(db, userId, id)).toBe(true);
      expect(await db.nugetToken.count({ where: { userId } })).toBe(0);
    } finally {
      await db.nugetTrustedPublisher.deleteMany({ where: { userId } });
      await db.$executeRaw`DELETE FROM "User" WHERE "id" = ${userId}`;
    }
  });
  it("reserves normalized identities after deleting a published release", async () => {
    await db.release.delete({ where: { id: "published" } });
    await expect(draft("user", "01.0.0.0+new-build")).rejects.toBeInstanceOf(
      ReleaseIdentityConflictError,
    );
    await expect(
      db.$executeRawUnsafe(`INSERT INTO "Package" ("id", "name") VALUES ('other', 'USER.PACKAGE')`),
    ).rejects.toThrow();
  });
  it("allows only one concurrent draft for equivalent normalized versions", async () => {
    const results = await Promise.allSettled([
      draft("dev", "3.0.0-Beta+one"),
      draft("dev", "03.0.0.0-beta+two"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      await db.release.count({ where: { packageId: "dev", nugetVersion: "3.0.0-beta" } }),
    ).toBe(1);
  });
  it("matches underscores literally when checking case-insensitive package ownership", async () => {
    await db.$executeRawUnsafe(
      `INSERT INTO "Package" ("id", "name") VALUES ('underscore', 'Some_Library'), ('letter', 'SomeXLibrary')`,
    );
    const matches = await db.package.findMany({
      where: { name: packageNameFilter("SOME_LIBRARY") },
      select: { id: true },
    });
    expect(matches).toEqual([{ id: "underscore" }]);
  });
  it("serializes competing publication and file replacement without unlocking a published file", async () => {
    const r = await draft("user", "4.0.0");
    await edit(r.id, false, "original");
    await Promise.allSettled([edit(r.id, true), edit(r.id, false, "replacement")]);
    const settled = await db.release.findUniqueOrThrow({ where: { id: r.id } });
    expect(settled.artifactLocked).toBe(true);
    await expect(
      edit(r.id, false, settled.fileId === "original" ? "replacement" : "original"),
    ).rejects.toBeInstanceOf(ReleaseArtifactLockedError);
  });
  it("permanently reserves a published ID after project deletion", async () => {
    await db.release.deleteMany({ where: { packageId: "user" } });
    await db.package.delete({ where: { id: "user" } });
    expect(await existsPackageName({ name: "USER.PACKAGE" })).toBeGreaterThan(0);
    for (const audience of ["USER", "DEVELOPMENT"] as const) {
      await expect(
        createDevPackage({ name: "USER.PACKAGE", audience, userId: "other" }),
      ).rejects.toBeInstanceOf(PackageIdentityReservedError);
    }
    expect(await db.package.count({ where: { name: packageNameFilter("User.Package") } })).toBe(0);
  });
});
