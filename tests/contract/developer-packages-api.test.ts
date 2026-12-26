import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// The owner API under /api/v3/developer/packages (b-editor/beutl-web#394): the developer dashboard for the Beutl
// app, which calls it with its signed-in user's session. The Beutl client binds these responses, so the shapes are
// checked key by key. The simple @beutl/db helpers run against an in-memory database; the ones that retire stored
// files, and the storage itself, are stubbed.

const auth = vi.hoisted(() => ({ getUserId: vi.fn() }));
const storage = vi.hoisted(() => ({ store: vi.fn() }));
const cleanup = vi.hoisted(() => ({
  deleteDevPackage: vi.fn(),
  deleteDevPackageScreenshotAndFile: vi.fn(),
  deleteReleaseWithStorageCleanup: vi.fn(),
  replaceDevPackageIconFile: vi.fn(),
  refreshNugetPackageMetadata: vi.fn(),
}));
const archive = vi.hoisted(() => ({ readNugetPackage: vi.fn(), storedPackageReader: vi.fn() }));

vi.mock("../../packages/api/src/api/auth", () => auth);
vi.mock("../../packages/api/src/storage/files", () => ({
  createStorageOperations: () => ({ createDedicatedStorageFile: storage.store }),
}));
vi.mock("@beutl/db", async (original) => ({
  ...(await original<typeof import("@beutl/db")>()),
  ...cleanup,
}));
vi.mock("../../packages/api/src/nuget/archive", async (original) => ({
  ...(await original<typeof import("../../packages/api/src/nuget/archive")>()),
  readNugetPackage: archive.readNugetPackage,
  storedPackageReader: archive.storedPackageReader,
}));

import { MAX_PACKAGE_IMAGE_BYTES } from "@beutl/core";
import { setDbProvider } from "@beutl/db";
import { InvalidNugetPackageError } from "../../packages/api/src/nuget/archive";
import app from "../../packages/api/src/v3/developer-packages";
import {
  createDeveloperPackagesPrisma,
  type DeveloperPackagesState,
  type FileRow,
  type PackageRow,
  type ReleaseRow,
} from "../stubs/developer-packages-prisma";

const OWNER = "owner";
const OTHER = "someone-else";
const ORIGIN = "https://beutl.example";
const contentUrl = (id: string) => `${ORIGIN}/api/contents/${id}`;

const SUMMARY_KEYS = [
  "audience",
  "displayName",
  "downloads",
  "iconUrl",
  "latestVersion",
  "name",
  "published",
];
const PACKAGE_KEYS = [
  "audience",
  "description",
  "displayName",
  "iconUrl",
  "name",
  "packageType",
  "published",
  "releases",
  "screenshots",
  "shortDescription",
  "tags",
  "translations",
];
const RELEASE_KEYS = [
  "description",
  "downloads",
  "hasFile",
  "published",
  "targetVersion",
  "title",
  "translations",
  "version",
];
const ERROR_KEYS = ["documentation_url", "error_code", "message"];

function bytes(head: number[] | string, length = 64): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  out.set(typeof head === "string" ? [...head].map((char) => char.charCodeAt(0)) : head);
  return out;
}
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0]);
const GIF = bytes("GIF89a");
const WEBP = (() => {
  const out = bytes("RIFF");
  out.set(
    [..."WEBPVP8 "].map((char) => char.charCodeAt(0)),
    8,
  );
  return out;
})();
const TEXT = new TextEncoder().encode("This is a text file, not an image.");

type SendOptions = { json?: unknown; body?: BodyInit | null; headers?: HeadersInit };

function send(method: string, path: string, options: SendOptions = {}) {
  const headers = new Headers(options.headers);
  let body = options.body;
  if ("json" in options) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.json);
  }
  return app.request(path, { method, headers, body, duplex: "half" } as RequestInit);
}

const image = (data: Uint8Array<ArrayBuffer>, type = "image/png"): SendOptions => ({
  body: data,
  headers: { "content-type": type },
});

/** A body that counts how far it was read, and whether it was cancelled unread. */
function countedStream(total: number, head: Uint8Array = PNG, chunk = 1024 * 1024) {
  const counters = { pulled: 0, cancelled: false };
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        counters.pulled++;
        if (sent >= total) {
          controller.close();
          return;
        }
        const part = new Uint8Array(Math.min(chunk, total - sent));
        if (sent === 0) part.set(head.subarray(0, Math.min(head.length, part.length)));
        sent += part.length;
        controller.enqueue(part);
      },
      cancel() {
        counters.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, counters };
}

let state: DeveloperPackagesState;
let prisma: ReturnType<typeof createDeveloperPackagesPrisma>["prisma"];
let nextId: (prefix: string) => string;
let stored: { name: string; type: string; size: number }[];

function file(id: string, userId = OWNER): FileRow {
  return {
    id,
    userId,
    name: `${id}.bin`,
    mimeType: "application/octet-stream",
    objectKey: `objects/${id}`,
    size: 10n,
  };
}

function packageRow(fields: Partial<PackageRow> & Pick<PackageRow, "id" | "name">): PackageRow {
  return {
    audience: "USER",
    displayName: null,
    description: "",
    shortDescription: "",
    published: false,
    webSite: "",
    tags: [],
    iconFileId: null,
    userId: OWNER,
    interval: null,
    updatedAt: new Date(0),
    ...fields,
  };
}

function release(fields: Partial<ReleaseRow> & Pick<ReleaseRow, "id" | "version">): ReleaseRow {
  return {
    packageId: "pkg-user",
    title: `Release ${fields.version}`,
    description: `Notes for ${fields.version}`,
    targetVersion: "1.0.0-preview.10",
    fileId: null,
    published: false,
    artifactLocked: false,
    nugetMetadata: { id: "Lib.One" },
    nugetVersion: fields.version,
    downloads: 0n,
    ...fields,
  };
}

function seed() {
  state.files.push(
    file("icon"),
    file("shot-a"),
    file("shot-b"),
    file("nupkg-100"),
    file("nupkg-190"),
    file("nupkg-dev"),
    file("other-file", OTHER),
  );
  state.packages.push(
    packageRow({
      id: "pkg-user",
      name: "Lib.One",
      displayName: "Library One",
      description: "A long description",
      shortDescription: "A short description",
      tags: ["beutl-material", "effects", "color"],
      iconFileId: "icon",
    }),
    packageRow({
      id: "pkg-dev",
      name: "Lib.Sdk",
      audience: "DEVELOPMENT",
      description: "From the nuspec",
      published: true,
      tags: ["sdk"],
    }),
    packageRow({ id: "pkg-other", name: "Other.Lib", displayName: "Theirs", userId: OTHER }),
  );
  state.screenshots.push(
    { packageId: "pkg-user", fileId: "shot-b", order: 1 },
    { packageId: "pkg-user", fileId: "shot-a", order: 0 },
  );
  state.packageTranslations.push(
    {
      packageId: "pkg-user",
      lang: "en",
      displayName: "Library One (en)",
      shortDescription: "Short (en)",
      description: null,
    },
    {
      packageId: "pkg-user",
      lang: "ja",
      displayName: null,
      shortDescription: "短い説明",
      description: "長い説明",
    },
  );
  state.releases.push(
    release({
      id: "rel-100",
      version: "1.0.0",
      published: true,
      artifactLocked: true,
      fileId: "nupkg-100",
      downloads: 5n,
    }),
    release({ id: "rel-1100", version: "1.10.0", downloads: 2n }),
    release({ id: "rel-190", version: "1.9.0", fileId: "nupkg-190", downloads: 1n }),
    release({
      id: "rel-dev",
      packageId: "pkg-dev",
      version: "3.0.0",
      targetVersion: "",
      published: true,
      artifactLocked: true,
      fileId: "nupkg-dev",
      downloads: 7n,
    }),
    release({ id: "rel-other", packageId: "pkg-other", version: "1.0.0" }),
  );
  state.releaseTranslations.push({
    releaseId: "rel-100",
    lang: "ja",
    description: "リリースノート",
  });
}

const pkgUser = () => state.packages.find((pkg) => pkg.id === "pkg-user")!;
const releaseById = (id: string) => state.releases.find((item) => item.id === id)!;
const audits = () => state.audits.map(({ action, details }) => ({ action, details }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("PUBLIC_ORIGIN", ORIGIN);
  const fake = createDeveloperPackagesPrisma();
  state = fake.state;
  prisma = fake.prisma;
  nextId = fake.nextId;
  stored = [];
  setDbProvider(async () => prisma as never);
  auth.getUserId.mockResolvedValue(OWNER);
  storage.store.mockImplementation(
    async ({
      file: upload,
      userId,
      publish,
    }: {
      file: File;
      userId: string;
      publish?: (
        tx: unknown,
        record: { id: string; objectKey: string; size: bigint },
      ) => Promise<void>;
    }) => {
      const id = nextId("file");
      const record = { id, objectKey: `objects/${id}`, size: BigInt(upload.size) };
      state.files.push({ ...file(id, userId), name: upload.name, mimeType: upload.type });
      stored.push({ name: upload.name, type: upload.type, size: upload.size });
      await prisma.$transaction(async (tx) => await publish?.(tx, record));
      return { kind: "created", record };
    },
  );
  cleanup.deleteDevPackage.mockImplementation(async ({ packageId }: { packageId: string }) => {
    state.packages.splice(
      state.packages.findIndex((pkg) => pkg.id === packageId),
      1,
    );
  });
  cleanup.deleteDevPackageScreenshotAndFile.mockImplementation(
    async ({ packageId, fileId }: { packageId: string; fileId: string }) => {
      state.screenshots.splice(
        state.screenshots.findIndex((row) => row.packageId === packageId && row.fileId === fileId),
        1,
      );
    },
  );
  cleanup.deleteReleaseWithStorageCleanup.mockImplementation(async ({ id }: { id: string }) => {
    state.releases.splice(
      state.releases.findIndex((row) => row.id === id),
      1,
    );
  });
  cleanup.replaceDevPackageIconFile.mockImplementation(
    async ({ packageId, fileId }: { packageId: string; fileId: string }) => {
      state.packages.find((pkg) => pkg.id === packageId)!.iconFileId = fileId;
    },
  );
  cleanup.refreshNugetPackageMetadata.mockResolvedValue(undefined);
  archive.storedPackageReader.mockReturnValue("stored-reader");
  seed();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// Every route, aimed at a package that is not the caller's.
const ROUTES: [string, string, SendOptions?][] = [
  ["GET", "/{name}"],
  ["PATCH", "/{name}", { json: { displayName: "Taken over" } }],
  ["DELETE", "/{name}"],
  ["PUT", "/{name}/icon", image(PNG)],
  ["POST", "/{name}/screenshots", image(PNG)],
  ["PUT", "/{name}/screenshots/order", { json: { ids: [] } }],
  ["DELETE", "/{name}/screenshots/shot-a"],
  ["PATCH", "/{name}/releases/1.0.0", { json: { title: "Taken over" } }],
  ["DELETE", "/{name}/releases/1.0.0"],
];

describe("authentication and ownership", () => {
  it.each([
    ["GET", "/"],
    ["POST", "/", { json: { name: "New.Package" } }] as [string, string, SendOptions],
    ...ROUTES.map(
      ([method, path, options]) =>
        [method, path.replace("{name}", "Lib.One"), options] as [string, string, SendOptions?],
    ),
  ])("%s %s needs a signed-in user", async (method, path, options) => {
    auth.getUserId.mockResolvedValue(null);
    const before = structuredClone(state);
    const response = await send(method, path, options);
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({ error_code: "authenticationIsRequired" });
    expect(state).toEqual(before);
    expect(storage.store).not.toHaveBeenCalled();
  });

  it.each(ROUTES)(
    "%s %s on another user's package is 403 and changes nothing",
    async (method, path, options) => {
      const before = structuredClone(state);
      const response = await send(method, path.replace("{name}", "Other.Lib"), options);
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toMatchObject({ error_code: "doNotHavePermissions" });
      expect(state).toEqual(before);
      expect(storage.store).not.toHaveBeenCalled();
      for (const helper of Object.values(cleanup)) expect(helper).not.toHaveBeenCalled();
    },
  );

  it.each(ROUTES)("%s %s on a missing package is 404", async (method, path, options) => {
    const response = await send(method, path.replace("{name}", "Missing.Lib"), options);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error_code: "packageNotFound" });
    expect(state.audits).toEqual([]);
  });

  it.each([
    ["PUT", "/Other.Lib/icon", 403],
    ["POST", "/Other.Lib/screenshots", 403],
    ["PUT", "/Missing.Lib/icon", 404],
    ["POST", "/Lib.Sdk/screenshots", 400],
  ])("%s %s refuses before reading the image", async (method, path, status) => {
    const { stream, counters } = countedStream(4 * 1024 * 1024);
    const response = await send(method, path, {
      body: stream,
      headers: { "content-type": "image/png" },
    });
    expect(response.status).toBe(status);
    expect(counters).toEqual({ pulled: 0, cancelled: true });
  });

  it("matches the package ID case-insensitively", async () => {
    const response = await send("GET", "/lib.ONE");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ name: "Lib.One" });
  });
});

describe("GET /", () => {
  it("lists the caller's projects, hidden ones included", async () => {
    const response = await send("GET", "/");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    for (const summary of body) expect(Object.keys(summary).sort()).toEqual(SUMMARY_KEYS);
    expect(body).toStrictEqual([
      {
        name: "Lib.One",
        audience: "USER",
        displayName: "Library One",
        published: false,
        iconUrl: contentUrl("icon"),
        // NuGet order, in which 1.10.0 is newer than 1.9.0.
        latestVersion: "1.10.0",
        downloads: 8,
      },
      {
        name: "Lib.Sdk",
        audience: "DEVELOPMENT",
        displayName: "",
        published: true,
        iconUrl: null,
        latestVersion: "3.0.0",
        downloads: 7,
      },
    ]);
  });

  it("gives null for a project without releases", async () => {
    state.releases = state.releases.filter((row) => row.packageId !== "pkg-user");
    const body = await (await send("GET", "/")).json();
    expect(body[0]).toMatchObject({ name: "Lib.One", latestVersion: null, downloads: 0 });
  });
});

describe("GET /{name}", () => {
  it("returns the owner's view of a project", async () => {
    state.packageTranslations.push({
      packageId: "pkg-user",
      lang: "nl",
      displayName: "Geen taal van de site",
      shortDescription: null,
      description: null,
    });
    const response = await send("GET", "/Lib.One");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(PACKAGE_KEYS);
    for (const item of body.releases) expect(Object.keys(item).sort()).toEqual(RELEASE_KEYS);
    expect(body).toStrictEqual({
      name: "Lib.One",
      audience: "USER",
      published: false,
      displayName: "Library One",
      shortDescription: "A short description",
      description: "A long description",
      packageType: "material",
      tags: ["effects", "color"],
      iconUrl: contentUrl("icon"),
      screenshots: [
        { id: "shot-a", url: contentUrl("shot-a") },
        { id: "shot-b", url: contentUrl("shot-b") },
      ],
      translations: [
        {
          lang: "en",
          displayName: "Library One (en)",
          shortDescription: "Short (en)",
          description: null,
        },
        { lang: "ja", displayName: null, shortDescription: "短い説明", description: "長い説明" },
      ],
      releases: [
        {
          version: "1.10.0",
          title: "Release 1.10.0",
          description: "Notes for 1.10.0",
          targetVersion: "1.0.0-preview.10",
          published: false,
          hasFile: false,
          downloads: 2,
          translations: [],
        },
        {
          version: "1.9.0",
          title: "Release 1.9.0",
          description: "Notes for 1.9.0",
          targetVersion: "1.0.0-preview.10",
          published: false,
          hasFile: true,
          downloads: 1,
          translations: [],
        },
        {
          version: "1.0.0",
          title: "Release 1.0.0",
          description: "Notes for 1.0.0",
          targetVersion: "1.0.0-preview.10",
          published: true,
          hasFile: true,
          downloads: 5,
          translations: [{ lang: "ja", description: "リリースノート" }],
        },
      ],
    });
  });
});

describe("POST /", () => {
  it("creates a hidden store project and records it", async () => {
    const response = await send("POST", "/", {
      json: { name: "New.Package" },
      headers: {
        "cf-connecting-ip": "203.0.113.5",
        // A client can send these; the audit log ignores them (#397).
        "x-real-ip": "198.51.100.1",
        "x-forwarded-for": "198.51.100.2",
        "user-agent": "Beutl/2.0",
        "Mod-CF-Client-Port": "443",
      },
    });
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(PACKAGE_KEYS);
    expect(body).toStrictEqual({
      name: "New.Package",
      audience: "USER",
      published: false,
      displayName: "",
      shortDescription: "",
      description: "",
      packageType: "extension",
      tags: [],
      iconUrl: null,
      screenshots: [],
      translations: [],
      releases: [],
    });
    const created = state.packages.find((pkg) => pkg.name === "New.Package")!;
    expect(created).toMatchObject({ userId: OWNER, audience: "USER", published: false });
    expect(state.audits).toEqual([
      {
        userId: OWNER,
        action: "developer.createPackage",
        details: `packageId: ${created.id}, name: New.Package`,
        ipAddress: "203.0.113.5",
        userAgent: "Beutl/2.0",
        port: "443",
      },
    ]);
  });

  it("creates a development library when asked", async () => {
    const response = await send("POST", "/", {
      json: { name: "Dev.Tools", audience: "DEVELOPMENT" },
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ name: "Dev.Tools", audience: "DEVELOPMENT" });
  });

  it.each(["abc", "a".repeat(50), "My_Package-2.Core"])("accepts the ID %s", async (name) => {
    expect((await send("POST", "/", { json: { name } })).status).toBe(201);
  });

  it.each(["ab", "a".repeat(51), "has space", "a..b", ".start", "end-", "名前のあるパッケージ"])(
    "refuses the ID %j with invalidPackageName",
    async (name) => {
      const response = await send("POST", "/", { json: { name } });
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body).toMatchObject({ error_code: "invalidPackageName", field: "name" });
      expect(body.message).toContain("3 to 50 characters");
      expect(state.packages).toHaveLength(3);
      expect(state.audits).toEqual([]);
    },
  );

  it("refuses an ID another package has, whatever its case", async () => {
    const response = await send("POST", "/", { json: { name: "OTHER.lib" } });
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toMatchObject({ error_code: "packageNameUnavailable", field: "name" });
    expect(body.message).toContain("Another package already has the ID");
    expect(state.packages).toHaveLength(3);
  });

  it("refuses an ID that was published before and stays reserved", async () => {
    state.publishedVersions.push({ name: "gone.lib", version: "1.0.0", releaseId: "deleted" });
    const response = await send("POST", "/", { json: { name: "Gone.Lib" } });
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toMatchObject({ error_code: "packageNameUnavailable", field: "name" });
    expect(body.message).toContain("stays reserved");
  });

  it("refuses an ID reserved while the request was checking it", async () => {
    const count = vi.spyOn(prisma.publishedPackageVersion, "count").mockResolvedValue(0);
    state.publishedVersions.push({ name: "racing.lib", version: "1.0.0", releaseId: "deleted" });
    const response = await send("POST", "/", { json: { name: "Racing.Lib" } });
    count.mockRestore();
    expect(response.status).toBe(409);
    expect((await response.json()).message).toContain("stays reserved");
  });

  it.each([
    [{}, "name", "name is required"],
    [{ name: 42 }, "name", "name must be a string"],
    [{ name: "Ok.Name", audience: "ADMIN" }, "audience", "audience must be USER or DEVELOPMENT"],
    [{ name: "Ok.Name", published: true }, "published", "published is not a field of this request"],
  ])("refuses the body %j", async (json, field, message) => {
    const response = await send("POST", "/", { json });
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({
      error_code: "invalidRequestBody",
      message,
      documentation_url: null,
      field,
    });
  });
});

describe("PATCH /{name}", () => {
  it("changes only the fields it names", async () => {
    const before = structuredClone(state);
    const response = await send("PATCH", "/Lib.One", { json: { shortDescription: "New summary" } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(PACKAGE_KEYS);
    expect(body).toMatchObject({
      displayName: "Library One",
      shortDescription: "New summary",
      description: "A long description",
      tags: ["effects", "color"],
      packageType: "material",
      published: false,
    });
    expect(pkgUser()).toEqual({ ...before.packages[0], shortDescription: "New summary" });
    expect(state.packageTranslations).toEqual(before.packageTranslations);
    expect(audits()).toEqual([
      { action: "developer.updatePackage", details: "packageId: pkg-user" },
    ]);
  });

  it("keeps the short description when only the display name changes", async () => {
    await send("PATCH", "/Lib.One", { json: { displayName: "Renamed" } });
    expect(pkgUser()).toMatchObject({
      displayName: "Renamed",
      shortDescription: "A short description",
    });
  });

  it("changes the description", async () => {
    const response = await send("PATCH", "/Lib.One", { json: { description: "Rewritten" } });
    expect(await response.json()).toMatchObject({ description: "Rewritten" });
    expect(pkgUser().description).toBe("Rewritten");
  });

  it("removes a translation's text with null or an empty string and keeps what it omits", async () => {
    const response = await send("PATCH", "/Lib.One", {
      json: {
        translations: [
          { lang: "en", displayName: null },
          { lang: "ja", shortDescription: "", description: "新しい説明" },
        ],
      },
    });
    expect(response.status).toBe(200);
    expect((await response.json()).translations).toStrictEqual([
      { lang: "en", displayName: null, shortDescription: "Short (en)", description: null },
      { lang: "ja", displayName: null, shortDescription: null, description: "新しい説明" },
    ]);
  });

  it("drops a language left with no text, which then falls back to the original", async () => {
    await send("PATCH", "/Lib.One", {
      json: { translations: [{ lang: "en", displayName: "", shortDescription: null }] },
    });
    expect(state.packageTranslations.map((row) => row.lang)).toEqual(["ja"]);
  });

  it("adds a translation", async () => {
    await send("PATCH", "/Lib.One", {
      json: { translations: [{ lang: "en", description: "English description" }] },
    });
    expect(state.packageTranslations.find((row) => row.lang === "en")).toMatchObject({
      displayName: "Library One (en)",
      shortDescription: "Short (en)",
      description: "English description",
    });
  });

  it("trims the tags, drops empty and repeated ones, and keeps the type", async () => {
    const response = await send("PATCH", "/Lib.One", {
      json: { tags: [" glow ", "effects", "", "   ", "glow"] },
    });
    expect(await response.json()).toMatchObject({
      tags: ["glow", "effects"],
      packageType: "material",
    });
    expect(pkgUser().tags).toEqual(["beutl-material", "glow", "effects"]);
  });

  it("changes the type without dropping a tag", async () => {
    await send("PATCH", "/Lib.One", { json: { packageType: "both" } });
    expect(pkgUser().tags).toEqual(["beutl-material", "beutl-template", "effects", "color"]);
    const response = await send("PATCH", "/Lib.One", { json: { packageType: "extension" } });
    expect(await response.json()).toMatchObject({
      packageType: "extension",
      tags: ["effects", "color"],
    });
    expect(pkgUser().tags).toEqual(["effects", "color"]);
  });

  it("sets the tags and the type together", async () => {
    await send("PATCH", "/Lib.One", { json: { tags: ["preset"], packageType: "template" } });
    expect(pkgUser().tags).toEqual(["beutl-template", "preset"]);
  });

  it.each(["beutl-template", " beutl-material "])("refuses the reserved tag %j", async (tag) => {
    const response = await send("PATCH", "/Lib.One", { json: { tags: ["fine", tag] } });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error_code: "invalidRequestBody",
      field: "tags",
    });
    expect(pkgUser().tags).toEqual(["beutl-material", "effects", "color"]);
  });

  it.each([
    ["entries", Array.from({ length: 51 }, (_, i) => `tag-${i}`)],
    ["characters", ["x".repeat(101)]],
  ])("refuses tags with too many %s", async (_, tags) => {
    const response = await send("PATCH", "/Lib.One", { json: { tags } });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error_code: "invalidRequestBody" });
    expect(pkgUser().tags).toEqual(["beutl-material", "effects", "color"]);
  });

  it("publishes and records only the change of visibility", async () => {
    const response = await send("PATCH", "/Lib.One", { json: { published: true } });
    expect(await response.json()).toMatchObject({ published: true });
    expect(pkgUser().published).toBe(true);
    expect(audits()).toEqual([
      { action: "developer.publishPackage", details: "packageId: pkg-user" },
    ]);
  });

  it("records nothing when the visibility stays as it is", async () => {
    const response = await send("PATCH", "/Lib.One", { json: { published: false } });
    expect(response.status).toBe(200);
    expect(state.audits).toEqual([]);
  });

  it("records a listing change and a hide together", async () => {
    pkgUser().published = true;
    await send("PATCH", "/Lib.One", { json: { displayName: "Renamed", published: false } });
    expect(audits()).toEqual([
      { action: "developer.updatePackage", details: "packageId: pkg-user" },
      { action: "developer.unpublishPackage", details: "packageId: pkg-user" },
    ]);
  });

  it("accepts text at the limits", async () => {
    const response = await send("PATCH", "/Lib.One", {
      json: {
        displayName: "d".repeat(50),
        shortDescription: "s".repeat(200),
        description: "x".repeat(1000),
        translations: [{ lang: "ja", displayName: "名".repeat(50) }],
      },
    });
    expect(response.status).toBe(200);
  });

  it.each([
    [
      { shortDescription: "s".repeat(201) },
      "shortDescription",
      "shortDescription must be at most 200 characters",
    ],
    [{ displayName: "d".repeat(51) }, "displayName", "displayName must be at most 50 characters"],
    [
      { description: "x".repeat(1001) },
      "description",
      "description must be at most 1000 characters",
    ],
    [{ displayName: null }, "displayName", "displayName must be a string"],
    [{ published: "yes" }, "published", "published must be true or false"],
    [
      { packageType: "plugin" },
      "packageType",
      "packageType must be one of: extension, material, template, both",
    ],
    [{ tags: "effects" }, "tags", "tags must be an array of strings"],
    [{ tags: ["ok", 3] }, "tags[1]", "tags[1] must be a string"],
    [
      { translations: [{ lang: "en", description: "x".repeat(1001) }] },
      "translations[0].description",
      "translations[0].description must be at most 1000 characters",
    ],
    [
      { translations: [{ lang: "ja" }, { lang: "nl", displayName: "Naam" }] },
      "translations[1].lang",
      "translations[1].lang must be one of: ja, en, zh-CN, ko, es, de, fr, it, pl, pt-BR, ru, tr, vi",
    ],
    [
      { translations: [{ displayName: "Name" }] },
      "translations[0].lang",
      "translations[0].lang is required",
    ],
    [
      { translations: [{ lang: "en", title: "Name" }] },
      "translations[0].title",
      "translations[0].title is not a field of this request",
    ],
    [{ pricing: [] }, "pricing", "pricing is not a field of this request"],
  ])("refuses %j, naming the field", async (json, field, message) => {
    const before = structuredClone(state);
    const response = await send("PATCH", "/Lib.One", { json });
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({
      error_code: "invalidRequestBody",
      message,
      documentation_url: null,
      field,
    });
    expect(state).toEqual(before);
  });

  it.each([
    ["{}", "The request body must name at least one field to change"],
    ["[]", "The request body must be a JSON object"],
    ["{", "The request body must be JSON"],
  ])("refuses the body %s without a field", async (body, message) => {
    const response = await send("PATCH", "/Lib.One", {
      body,
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(400);
    const json = await response.json();
    expect(Object.keys(json).sort()).toEqual(ERROR_KEYS);
    expect(json).toMatchObject({ error_code: "invalidRequestBody", message });
  });

  it.each([
    "packageType",
    "displayName",
    "shortDescription",
    "description",
    "tags",
    "translations",
  ])("refuses %s on a development library", async (field) => {
    const values: Record<string, unknown> = {
      packageType: "material",
      displayName: "SDK",
      shortDescription: "SDK",
      description: "SDK",
      tags: ["sdk"],
      translations: [],
    };
    const response = await send("PATCH", "/Lib.Sdk", { json: { [field]: values[field] } });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error_code: "invalidRequestBody", field });
  });

  it("hides a development library", async () => {
    const response = await send("PATCH", "/Lib.Sdk", { json: { published: false } });
    expect(response.status).toBe(200);
    expect(audits()).toEqual([
      { action: "developer.unpublishPackage", details: "packageId: pkg-dev" },
    ]);
  });

  it("records no address from X-Forwarded-For alone, which the client writes", async () => {
    await send("PATCH", "/Lib.One", {
      json: { displayName: "Renamed" },
      headers: { "X-Forwarded-For": "198.51.100.7,10.0.0.1", "user-agent": "Beutl/2.0" },
    });
    expect(state.audits[0]).toMatchObject({
      userId: OWNER,
      ipAddress: null,
      userAgent: "Beutl/2.0",
      port: null,
    });
  });
});

describe("DELETE /{name}", () => {
  it("deletes the project and records it", async () => {
    const response = await send("DELETE", "/Lib.One");
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(cleanup.deleteDevPackage).toHaveBeenCalledWith({ packageId: "pkg-user" });
    expect(audits()).toEqual([
      { action: "developer.deletePackage", details: "packageId: pkg-user" },
    ]);
    expect((await send("GET", "/Lib.One")).status).toBe(404);
  });
});

describe("PUT /{name}/icon", () => {
  it("stores the icon and replaces the old one in the same commit", async () => {
    const response = await send("PUT", "/Lib.One/icon", image(PNG));
    expect(response.status).toBe(200);
    const body = await response.json();
    const newIcon = pkgUser().iconFileId!;
    expect(newIcon).not.toBe("icon");
    expect(body).toStrictEqual({ iconUrl: contentUrl(newIcon) });
    expect(cleanup.replaceDevPackageIconFile).toHaveBeenCalledWith({
      packageId: "pkg-user",
      fileId: newIcon,
      prisma: expect.anything(),
    });
    expect(storage.store).toHaveBeenCalledWith(expect.objectContaining({ userId: OWNER }));
    expect(stored).toEqual([{ name: "Lib.One-icon.png", type: "image/png", size: PNG.length }]);
    expect(audits()).toEqual([
      { action: "developer.updatePackage", details: "packageId: pkg-user" },
    ]);
  });

  it.each([
    ["image/jpeg", JPEG, "jpg"],
    ["image/gif", GIF, "gif"],
    ["image/webp", WEBP, "webp"],
  ] as const)("takes an %s image by its signature", async (type, data, extension) => {
    const response = await send("PUT", "/Lib.One/icon", image(data, type));
    expect(response.status).toBe(200);
    expect(stored).toEqual([{ name: `Lib.One-icon.${extension}`, type, size: data.length }]);
  });

  it("stores a PNG sent as image/jpeg as the PNG it is", async () => {
    const response = await send("PUT", "/Lib.One/icon", image(PNG, "image/jpeg; charset=binary"));
    expect(response.status).toBe(200);
    expect(stored).toEqual([{ name: "Lib.One-icon.png", type: "image/png", size: PNG.length }]);
  });

  it.each([
    ["text sent as image/png", TEXT, "image/png"],
    ["a PNG sent as text/plain", PNG, "text/plain"],
    ["a PNG sent without a type", PNG, ""],
    ["an empty body", new Uint8Array(0), "image/png"],
    ["a truncated JPEG signature", bytes([0xff, 0xd8], 2), "image/jpeg"],
  ])("refuses %s", async (_label, data, type) => {
    const response = await send("PUT", "/Lib.One/icon", {
      body: data as Uint8Array<ArrayBuffer>,
      headers: type ? { "content-type": type } : {},
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error_code: "invalidImageFile" });
    expect(storage.store).not.toHaveBeenCalled();
    expect(pkgUser().iconFileId).toBe("icon");
    expect(state.audits).toEqual([]);
  });

  it("takes an image of exactly the size limit", async () => {
    const { stream } = countedStream(MAX_PACKAGE_IMAGE_BYTES);
    const response = await send("PUT", "/Lib.One/icon", {
      body: stream,
      headers: { "content-type": "image/png" },
    });
    expect(response.status).toBe(200);
    expect(stored[0]?.size).toBe(MAX_PACKAGE_IMAGE_BYTES);
  });

  it("stops reading an image one byte over the limit", async () => {
    const { stream, counters } = countedStream(MAX_PACKAGE_IMAGE_BYTES + 1);
    const response = await send("PUT", "/Lib.One/icon", {
      body: stream,
      headers: { "content-type": "image/png" },
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error_code: "fileIsTooLarge" });
    expect(counters.pulled).toBeLessThanOrEqual(MAX_PACKAGE_IMAGE_BYTES / (1024 * 1024) + 2);
    expect(storage.store).not.toHaveBeenCalled();
  });

  it("stops pulling a long body once it passes the limit", async () => {
    // Twice the limit: a handler that read to the end before refusing would pull every chunk.
    const { stream, counters } = countedStream(MAX_PACKAGE_IMAGE_BYTES * 2);
    const response = await send("PUT", "/Lib.One/icon", {
      body: stream,
      headers: { "content-type": "image/png" },
    });
    expect(response.status).toBe(413);
    expect(counters.pulled).toBeLessThanOrEqual(MAX_PACKAGE_IMAGE_BYTES / (1024 * 1024) + 2);
    expect(counters.cancelled).toBe(true);
    expect(storage.store).not.toHaveBeenCalled();
  });

  it("refuses a declared length over the limit without reading", async () => {
    const { stream, counters } = countedStream(64);
    const response = await send("PUT", "/Lib.One/icon", {
      body: stream,
      headers: {
        "content-type": "image/png",
        "content-length": String(MAX_PACKAGE_IMAGE_BYTES + 1),
      },
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error_code: "fileIsTooLarge" });
    expect(counters).toEqual({ pulled: 0, cancelled: true });
  });

  it.each(["overQuota", "tooManyFiles"])("answers a full storage (%s)", async (kind) => {
    storage.store.mockResolvedValueOnce({ kind });
    const response = await send("PUT", "/Lib.One/icon", image(PNG));
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error_code: "storageQuotaExceeded" });
    expect(pkgUser().iconFileId).toBe("icon");
    expect(state.audits).toEqual([]);
  });

  it("changes a development library's icon", async () => {
    const response = await send("PUT", "/Lib.Sdk/icon", image(PNG));
    expect(response.status).toBe(200);
  });
});

describe("screenshots", () => {
  it("adds a screenshot last", async () => {
    const response = await send("POST", "/Lib.One/screenshots", image(WEBP, "image/webp"));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["id", "url"]);
    expect(body).toStrictEqual({ id: body.id, url: contentUrl(body.id) });
    expect(state.screenshots.find((row) => row.fileId === body.id)).toEqual({
      packageId: "pkg-user",
      fileId: body.id,
      order: 2,
    });
    expect(stored).toEqual([
      { name: "Lib.One-screenshot.webp", type: "image/webp", size: WEBP.length },
    ]);
    expect(audits()).toEqual([
      { action: "developer.updatePackage", details: "packageId: pkg-user" },
    ]);
    const listed = await (await send("GET", "/Lib.One")).json();
    expect(listed.screenshots.map((item: { id: string }) => item.id)).toEqual([
      "shot-a",
      "shot-b",
      body.id,
    ]);
  });

  it("refuses an image that is not one", async () => {
    const response = await send("POST", "/Lib.One/screenshots", image(TEXT));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error_code: "invalidImageFile" });
    expect(state.screenshots).toHaveLength(2);
  });

  it("refuses screenshots for a development library", async () => {
    const response = await send("POST", "/Lib.Sdk/screenshots", image(PNG));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error_code: "invalidRequestBody" });
    expect(storage.store).not.toHaveBeenCalled();
  });

  it("reorders the screenshots", async () => {
    const response = await send("PUT", "/Lib.One/screenshots/order", {
      json: { ids: ["shot-b", "shot-a"] },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({
      screenshots: [
        { id: "shot-b", url: contentUrl("shot-b") },
        { id: "shot-a", url: contentUrl("shot-a") },
      ],
    });
    expect(
      state.screenshots.toSorted((a, b) => a.order - b.order).map((row) => row.fileId),
    ).toEqual(["shot-b", "shot-a"]);
    expect(audits()).toEqual([
      { action: "developer.updatePackage", details: "packageId: pkg-user" },
    ]);
  });

  it.each([
    [["shot-a"]],
    [["shot-a", "shot-b", "shot-c"]],
    [["shot-a", "shot-a"]],
    [["shot-a", "shot-x"]],
    [[]],
  ])("refuses an order that is not exactly the current screenshots: %j", async (ids) => {
    const before = structuredClone(state);
    const response = await send("PUT", "/Lib.One/screenshots/order", { json: { ids } });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error_code: "invalidRequestBody", field: "ids" });
    expect(state).toEqual(before);
  });

  it("refuses an order that is not a list", async () => {
    const response = await send("PUT", "/Lib.One/screenshots/order", { json: { ids: "shot-a" } });
    expect(await response.json()).toMatchObject({
      error_code: "invalidRequestBody",
      field: "ids",
      message: "ids must be an array of strings",
    });
  });

  it("deletes a screenshot", async () => {
    const response = await send("DELETE", "/Lib.One/screenshots/shot-a");
    expect(response.status).toBe(204);
    expect(cleanup.deleteDevPackageScreenshotAndFile).toHaveBeenCalledWith({
      packageId: "pkg-user",
      fileId: "shot-a",
      prisma: expect.anything(),
    });
    expect(state.screenshots.map((row) => row.fileId)).toEqual(["shot-b"]);
    expect(audits()).toEqual([
      { action: "developer.updatePackage", details: "packageId: pkg-user" },
    ]);
  });

  it("answers packageResourceNotFound for a screenshot the project does not have", async () => {
    const response = await send("DELETE", "/Lib.One/screenshots/other-file");
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error_code: "packageResourceNotFound" });
    expect(cleanup.deleteDevPackageScreenshotAndFile).not.toHaveBeenCalled();
    expect(state.audits).toEqual([]);
  });
});

describe("PATCH /{name}/releases/{version}", () => {
  it("finds the release by its NuGet version and changes only the fields it names", async () => {
    const before = structuredClone(releaseById("rel-1100"));
    const response = await send("PATCH", "/Lib.One/releases/1.10", { json: { title: "Faster" } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(RELEASE_KEYS);
    expect(body).toStrictEqual({
      version: "1.10.0",
      title: "Faster",
      description: "Notes for 1.10.0",
      targetVersion: "1.0.0-preview.10",
      published: false,
      hasFile: false,
      downloads: 2,
      translations: [],
    });
    expect(releaseById("rel-1100")).toEqual({ ...before, title: "Faster" });
    expect(cleanup.refreshNugetPackageMetadata).toHaveBeenCalledWith(expect.anything(), {
      id: "pkg-user",
      audience: "USER",
    });
    expect(audits()).toEqual([
      { action: "developer.updateRelease", details: "releaseId: rel-1100" },
    ]);
  });

  it("changes the notes, the target and the translations", async () => {
    const response = await send("PATCH", "/Lib.One/releases/1.0.0", {
      json: {
        description: "New notes",
        targetVersion: "[2.0.0-preview.1, )",
        translations: [
          { lang: "ja", description: null },
          { lang: "en", description: "Notes (en)" },
        ],
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      description: "New notes",
      targetVersion: "[2.0.0-preview.1, )",
      translations: [{ lang: "en", description: "Notes (en)" }],
    });
  });

  it("publishes a release that has a file and records both entries", async () => {
    const response = await send("PATCH", "/Lib.One/releases/1.9.0", { json: { published: true } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ published: true, hasFile: true });
    expect(releaseById("rel-190")).toMatchObject({ published: true, artifactLocked: true });
    expect(state.publishedVersions).toEqual([
      { name: "lib.one", version: "1.9.0", releaseId: "rel-190" },
    ]);
    expect(archive.readNugetPackage).not.toHaveBeenCalled();
    expect(audits()).toEqual([
      { action: "developer.updateRelease", details: "releaseId: rel-190" },
      { action: "developer.publishRelease", details: "releaseId: rel-190" },
    ]);
  });

  it("hides a release and records it", async () => {
    await send("PATCH", "/Lib.One/releases/1.0.0", { json: { published: false } });
    expect(releaseById("rel-100").published).toBe(false);
    expect(audits()).toEqual([
      { action: "developer.updateRelease", details: "releaseId: rel-100" },
      { action: "developer.unpublishRelease", details: "releaseId: rel-100" },
    ]);
  });

  it("refuses to publish a release without a file", async () => {
    const before = structuredClone(state);
    const response = await send("PATCH", "/Lib.One/releases/1.10.0", {
      json: { title: "Ready", published: true },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error_code: "cannotPublishAReleaseThatDoesNotHaveAnAsset",
    });
    expect(state).toEqual(before);
  });

  it("reads a migrated draft's file for its NuGet metadata before publishing it", async () => {
    releaseById("rel-190").nugetMetadata = null;
    archive.readNugetPackage.mockResolvedValue({
      metadata: { id: "Lib.One", version: "1.9.0", dependencyGroups: [] },
      nuspec: "<package />",
      readme: null,
    });
    const response = await send("PATCH", "/Lib.One/releases/1.9.0", { json: { published: true } });
    expect(response.status).toBe(200);
    expect(archive.storedPackageReader).toHaveBeenCalledWith("objects/nupkg-190", 10);
    expect(archive.readNugetPackage).toHaveBeenCalledWith("stored-reader", {
      id: "Lib.One",
      version: "1.9.0",
    });
    expect(releaseById("rel-190")).toMatchObject({ published: true, nuspec: "<package />" });
  });

  it("refuses to publish a migrated draft whose file is not a package", async () => {
    releaseById("rel-190").nugetMetadata = null;
    archive.readNugetPackage.mockRejectedValue(new InvalidNugetPackageError("Missing manifest"));
    const response = await send("PATCH", "/Lib.One/releases/1.9.0", { json: { published: true } });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error_code: "invalidPackageFile" });
    expect(releaseById("rel-190").published).toBe(false);
  });

  it("refuses to publish a version another release published before", async () => {
    state.publishedVersions.push({ name: "lib.one", version: "1.9.0", releaseId: "deleted" });
    const response = await send("PATCH", "/Lib.One/releases/1.9.0", { json: { published: true } });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error_code: "releaseVersionAlreadyExists" });
    expect(releaseById("rel-190").published).toBe(false);
  });

  it("refuses to empty a store extension's target version", async () => {
    const response = await send("PATCH", "/Lib.One/releases/1.0.0", {
      json: { targetVersion: "" },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error_code: "invalidRequestBody",
      field: "targetVersion",
      message: "targetVersion cannot be empty on a USER package",
    });
  });

  it("refuses to save a store extension's release that has no target, as the dashboard does", async () => {
    releaseById("rel-190").targetVersion = "";
    const before = structuredClone(state);
    const response = await send("PATCH", "/Lib.One/releases/1.9.0", { json: { published: true } });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error_code: "invalidRequestBody",
      field: "targetVersion",
    });
    expect(state).toEqual(before);
    const fixed = await send("PATCH", "/Lib.One/releases/1.9.0", {
      json: { published: true, targetVersion: "2.0.0-preview.1" },
    });
    expect(fixed.status).toBe(200);
  });

  it("leaves a development library without a target", async () => {
    const response = await send("PATCH", "/Lib.Sdk/releases/3.0.0", {
      json: { targetVersion: "", title: "SDK 3" },
    });
    expect(response.status).toBe(200);
    expect(cleanup.refreshNugetPackageMetadata).toHaveBeenCalledWith(expect.anything(), {
      id: "pkg-dev",
      audience: "DEVELOPMENT",
    });
  });

  it.each([
    [
      { targetVersion: "next" },
      "targetVersion",
      "targetVersion must be a SemVer version or a NuGet version range",
    ],
    [{ title: "t".repeat(51) }, "title", "title must be at most 50 characters"],
    [
      { description: "x".repeat(1001) },
      "description",
      "description must be at most 1000 characters",
    ],
    [{ published: 1 }, "published", "published must be true or false"],
    [
      { translations: [{ lang: "en", displayName: "Notes" }] },
      "translations[0].displayName",
      "translations[0].displayName is not a field of this request",
    ],
    [{ version: "2.0.0" }, "version", "version is not a field of this request"],
  ])("refuses %j, naming the field", async (json, field, message) => {
    const response = await send("PATCH", "/Lib.One/releases/1.0.0", { json });
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({
      error_code: "invalidRequestBody",
      message,
      documentation_url: null,
      field,
    });
  });

  it("refuses an empty change", async () => {
    const response = await send("PATCH", "/Lib.One/releases/1.0.0", { json: {} });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error_code: "invalidRequestBody" });
  });

  it.each(["9.9.9", "not-a-version", "1.0.0-preview.1"])(
    "answers releaseNotFound for %s",
    async (version) => {
      const response = await send("PATCH", `/Lib.One/releases/${version}`, {
        json: { title: "x" },
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error_code: "releaseNotFound" });
    },
  );
});

describe("DELETE /{name}/releases/{version}", () => {
  it("deletes the release and records it", async () => {
    const response = await send("DELETE", "/Lib.One/releases/1.9");
    expect(response.status).toBe(204);
    expect(cleanup.deleteReleaseWithStorageCleanup).toHaveBeenCalledWith({
      id: "rel-190",
      userId: OWNER,
    });
    expect(audits()).toEqual([
      { action: "developer.deleteRelease", details: "releaseId: rel-190" },
    ]);
  });

  it("answers releaseNotFound for a version the project does not have", async () => {
    const response = await send("DELETE", "/Lib.One/releases/2.0.0");
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error_code: "releaseNotFound" });
    expect(cleanup.deleteReleaseWithStorageCleanup).not.toHaveBeenCalled();
  });
});
