import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Hono } from "hono";
import { sign } from "hono/jwt";
import {
  MAX_SETTINGS_SYNC_DOCUMENT_BYTES,
  MAX_SETTINGS_SYNC_REQUEST_BYTES,
  SETTINGS_SYNC_DOCUMENT_LIMIT,
  SETTINGS_SYNC_TEMPLATE_DOCUMENT_LIMIT,
} from "@beutl/core";
import { setDbProvider } from "@beutl/db";
import { v3 } from "@beutl/api/app";
import { createInMemoryPrisma } from "../stubs/in-memory-prisma";

const OWNER = "settings-sync-owner";
const OTHER = "settings-sync-other";
const JWT_SECRET = "settings-sync-test-secret";

function makeApp() {
  return new Hono().basePath("/api/v3").route("/", v3);
}

async function authorization(userId: string) {
  const token = await sign(
    {
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": userId,
      exp: Math.floor(Date.now() / 1_000) + 300,
    },
    JWT_SECRET,
    "HS256",
  );
  return `Bearer ${token}`;
}

async function request(
  path: string,
  {
    method = "GET",
    body,
    userId = OWNER,
    headers = {},
  }: {
    method?: string;
    body?: string;
    userId?: string | null;
    headers?: Record<string, string>;
  } = {},
) {
  return await makeApp().request(`/api/v3/settings-sync${path}`, {
    method,
    headers: {
      ...(userId === null ? {} : { Authorization: await authorization(userId) }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body }),
  });
}

async function put(name: string, body: unknown, userId: string = OWNER) {
  return await request(`/${name}`, {
    method: "PUT",
    body: JSON.stringify(body),
    userId,
  });
}

// Creates a document and returns the revision the server started it at.
async function create(name: string, content: object, userId: string = OWNER) {
  const response = await put(name, { baseRevision: null, content }, userId);
  expect(response.status).toBe(200);
  return ((await response.json()) as { revision: number }).revision;
}

// Starts the next documents from these draws; other callers still get real
// random values.
function drawRandomValues(draws: number[]) {
  const queue = [...draws];
  const getRandomValues = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(((array: ArrayBufferView) => {
    if (array instanceof Uint32Array && array.length === 1 && queue.length > 0) {
      array[0] = queue.shift()!;
      return array;
    }
    return getRandomValues(array as Uint32Array<ArrayBuffer>);
  }) as typeof globalThis.crypto.getRandomValues);
}

async function errorCodeOf(response: Response) {
  return ((await response.json()) as { error_code?: string }).error_code;
}

// A document of exactly `bytes` UTF-8 bytes once serialized: {"v":"..."}.
function documentOfBytes(bytes: number) {
  return { v: "x".repeat(bytes - JSON.stringify({ v: "" }).length) };
}

describe("settings sync document store", () => {
  let memory: ReturnType<typeof createInMemoryPrisma>;

  beforeEach(() => {
    memory = createInMemoryPrisma();
    setDbProvider(async () => memory.prisma as never);
    vi.stubEnv("JWT_SECRET", JWT_SECRET);
    vi.stubEnv("JWT_ISSUER", "");
    vi.stubEnv("JWT_AUDIENCE", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("requires a sign-in before touching any document", async () => {
    const provider = vi.fn(async () => memory.prisma as never);
    setDbProvider(provider);
    for (const [method, path] of [
      ["GET", ""],
      ["DELETE", ""],
      ["GET", "/settings"],
      ["PUT", "/settings"],
      ["DELETE", "/settings"],
    ]) {
      const response = await request(path, {
        method,
        userId: null,
        ...(method === "PUT" ? { body: JSON.stringify({ baseRevision: null, content: {} }) } : {}),
      });
      expect(response.status, `${method} ${path}`).toBe(401);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await errorCodeOf(response)).toBe("authenticationIsRequired");
    }
    expect(provider).not.toHaveBeenCalled();
  });

  it("creates a document, reads it back and lists it without content", async () => {
    const content = {
      theme: "dark",
      locale: "ja-JP",
      recent: [1, 2.5, null, true],
      nested: { label: "コメント", emptyArray: [], emptyObject: {} },
    };

    const created = await put("settings", {
      baseRevision: null,
      content,
      deviceName: "Studio PC",
      clientVersion: "2.0.0-preview.17",
    });

    expect(created.status).toBe(200);
    const write = await created.json();
    expect(write).toEqual({
      name: "settings",
      revision: expect.any(Number),
      updatedAt: expect.any(String),
    });
    const size = new TextEncoder().encode(JSON.stringify(content)).byteLength;
    expect(memory.state.settingsSyncDocuments.get(`${OWNER}\0settings`)).toMatchObject({
      content: JSON.stringify(content),
      size,
    });

    const read = await request("/settings");
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({
      name: "settings",
      revision: write.revision,
      size,
      updatedAt: write.updatedAt,
      deviceName: "Studio PC",
      clientVersion: "2.0.0-preview.17",
      content,
    });

    const keymapRevision = await create("keymap", { save: "Ctrl+S" });
    const listed = await request("");
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({
      documents: [
        {
          name: "keymap",
          revision: keymapRevision,
          size: JSON.stringify({ save: "Ctrl+S" }).length,
          updatedAt: expect.any(String),
          deviceName: null,
          clientVersion: null,
        },
        {
          name: "settings",
          revision: write.revision,
          size,
          updatedAt: write.updatedAt,
          deviceName: "Studio PC",
          clientVersion: "2.0.0-preview.17",
        },
      ],
    });
  });

  it("stores the content as compact JSON and returns every member it was given", async () => {
    // Formatting is not part of the document, and a member named like an
    // Object.prototype property is data like any other.
    const body = `{
      "baseRevision": null,
      "content": { "__proto__": { "x": 1 }, "constructor": "y" }
    }`;
    const stored = '{"__proto__":{"x":1},"constructor":"y"}';

    expect((await request("/settings", { method: "PUT", body })).status).toBe(200);

    expect(memory.state.settingsSyncDocuments.get(`${OWNER}\0settings`)).toMatchObject({
      content: stored,
      size: stored.length,
    });
    expect(await (await request("/settings")).text()).toContain(`"content":${stored}`);
  });

  it("advances the revision when the write names the stored one", async () => {
    const created = await put("settings", {
      baseRevision: null,
      content: { theme: "dark" },
      deviceName: "Laptop",
    });
    const { revision } = await created.json();

    const updated = await put("settings", { baseRevision: revision, content: { theme: "light" } });

    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ name: "settings", revision: revision + 1 });
    // The metadata describes the latest write, which named no device.
    expect(await (await request("/settings")).json()).toMatchObject({
      revision: revision + 1,
      content: { theme: "light" },
      deviceName: null,
    });
  });

  it("starts each new document at a random revision no greater than 2^30", async () => {
    // The lowest and highest draws map to the ends of the range, which leaves
    // 2^30 - 1 updates below the Int column's maximum.
    drawRandomValues([0, 0xffff_ffff]);

    expect(await create("settings", {})).toBe(1);
    expect(await create("keymap", {})).toBe(2 ** 30);
  });

  it("rejects a revision a client kept from before deleting everything", async () => {
    // Fixed draws: the first document starts where a constant start would, and
    // its recreation cannot land on a stale revision by chance.
    drawRandomValues([0, 41]);
    const first = await create("settings", { device: "A" });
    const updated = await put("settings", {
      baseRevision: first,
      content: { device: "A", step: 2 },
    });
    expect(await updated.json()).toMatchObject({ revision: first + 1 });

    expect((await request("", { method: "DELETE" })).status).toBe(204);
    const recreated = await create("settings", { device: "B" });
    expect([first, first + 1]).not.toContain(recreated);

    for (const stale of [first + 1, first]) {
      const response = await put("settings", { baseRevision: stale, content: { device: "A" } });
      expect(response.status, `baseRevision ${stale}`).toBe(409);
      expect(await errorCodeOf(response)).toBe("settingsSyncConflict");
    }
    expect(await (await request("/settings")).json()).toMatchObject({
      revision: recreated,
      content: { device: "B" },
    });
  });

  it("rejects a stale revision without changing the document", async () => {
    const revision = await create("settings", { theme: "dark" });
    await put("settings", { baseRevision: revision, content: { theme: "light" } });

    const stale = await put("settings", { baseRevision: revision, content: { theme: "blue" } });

    expect(stale.status).toBe(409);
    expect(await errorCodeOf(stale)).toBe("settingsSyncConflict");
    expect(await (await request("/settings")).json()).toMatchObject({
      revision: revision + 1,
      content: { theme: "light" },
    });
  });

  it("rejects creating a document that already exists", async () => {
    const revision = await create("settings", { theme: "dark" });

    const again = await put("settings", { baseRevision: null, content: { theme: "light" } });

    expect(again.status).toBe(409);
    expect(await errorCodeOf(again)).toBe("settingsSyncConflict");
    expect(await (await request("/settings")).json()).toMatchObject({
      revision,
      content: { theme: "dark" },
    });
  });

  it("treats an update of a missing document as a conflict and creates nothing", async () => {
    const response = await put("settings", { baseRevision: 1, content: { theme: "dark" } });

    expect(response.status).toBe(409);
    expect(await errorCodeOf(response)).toBe("settingsSyncConflict");
    expect(memory.state.settingsSyncDocuments.size).toBe(0);
  });

  it("reports a first write that loses the insert race as a conflict", async () => {
    const revision = await create("settings", { theme: "dark" });
    // The racing writer's row was not visible to the existence check.
    vi.spyOn(memory.prisma.settingsSyncDocument, "findUnique").mockResolvedValueOnce(null);

    const response = await put("settings", { baseRevision: null, content: { theme: "light" } });

    expect(response.status).toBe(409);
    expect(await errorCodeOf(response)).toBe("settingsSyncConflict");
    expect(await (await request("/settings")).json()).toMatchObject({
      revision,
      content: { theme: "dark" },
    });
  });

  it("answers 404 for a document that does not exist", async () => {
    const response = await request("/keymap");

    expect(response.status).toBe(404);
    expect(await errorCodeOf(response)).toBe("settingsSyncDocumentNotFound");
  });

  it("deletes every document of the signed-in user only", async () => {
    await put("settings", { baseRevision: null, content: { a: 1 } });
    await put("keymap", { baseRevision: null, content: { b: 2 } });
    await put("settings", { baseRevision: null, content: { c: 3 } }, OTHER);

    const deleted = await request("", { method: "DELETE" });

    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");
    expect(await (await request("")).json()).toEqual({ documents: [] });
    expect((await (await request("", { userId: OTHER })).json()).documents).toHaveLength(1);
    // Deleting nothing is still a success.
    expect((await request("", { method: "DELETE" })).status).toBe(204);
  });

  it("deletes one document and leaves every other one", async () => {
    await create("settings", { a: 1 });
    const keymapRevision = await create("keymap", { b: 2 });
    const otherRevision = await create("settings", { c: 3 }, OTHER);

    const deleted = await request("/settings", { method: "DELETE" });

    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");
    expect((await request("/settings")).status).toBe(404);
    expect(await (await request("")).json()).toMatchObject({
      documents: [{ name: "keymap", revision: keymapRevision }],
    });
    expect(await (await request("/settings", { userId: OTHER })).json()).toMatchObject({
      revision: otherRevision,
      content: { c: 3 },
    });
  });

  it("answers 404 when deleting a document the user does not have", async () => {
    const revision = await create("settings", { owner: true });

    for (const [name, userId] of [
      ["keymap", OWNER],
      ["settings", OTHER],
    ]) {
      const response = await request(`/${name}`, { method: "DELETE", userId });
      expect(response.status, `${userId} ${name}`).toBe(404);
      expect(await errorCodeOf(response)).toBe("settingsSyncDocumentNotFound");
    }
    expect(await (await request("/settings")).json()).toMatchObject({
      revision,
      content: { owner: true },
    });
  });

  it("does not take an empty name for every document", async () => {
    await create("settings", {});

    const response = await request("/", { method: "DELETE" });

    expect(response.status).toBe(404);
    expect(memory.state.settingsSyncDocuments.size).toBe(1);
  });

  it("deletes a document whatever its revision and lets it be created again", async () => {
    // Fixed draws, so the recreation cannot land on the old revision by chance.
    drawRandomValues([0, 41]);
    const first = await create("settings", { device: "A" });
    await put("settings", { baseRevision: first, content: { device: "A", step: 2 } });

    expect((await request("/settings", { method: "DELETE" })).status).toBe(204);
    expect((await request("/settings", { method: "DELETE" })).status).toBe(404);

    const recreated = await create("settings", { device: "B" });
    expect([first, first + 1]).not.toContain(recreated);
    expect(await (await request("/settings")).json()).toMatchObject({
      revision: recreated,
      content: { device: "B" },
    });
  });

  it.each([
    "Settings",
    "1settings",
    "-settings",
    "settings_1",
    "settings.json",
    "a".repeat(33),
    "%E3%81%82",
    "settings%2Fkeymap",
  ])("rejects the document name %s", async (name) => {
    for (const response of [
      await request(`/${name}`),
      await put(name, { baseRevision: null, content: {} }),
      await request(`/${name}`, { method: "DELETE" }),
    ]) {
      expect(response.status).toBe(400);
      expect(await errorCodeOf(response)).toBe("invalidRequestBody");
    }
    expect(memory.state.settingsSyncDocuments.size).toBe(0);
  });

  it.each([
    "a",
    `a${"b".repeat(31)}`,
    "prompt-library",
    "color-palettes",
    "x-1",
    // What the desktop app names a template: the prefix and 26 base32 characters.
    `tpl-${"a2".repeat(13)}`,
  ])("accepts the document name %s", async (name) => {
    expect((await put(name, { baseRevision: null, content: {} })).status).toBe(200);
    expect((await request(`/${name}`)).status).toBe(200);
  });

  it.each([
    ["no baseRevision", { content: {} }],
    ["a zero baseRevision", { baseRevision: 0, content: {} }],
    ["a fractional baseRevision", { baseRevision: 1.5, content: {} }],
    ["a string baseRevision", { baseRevision: "1", content: {} }],
    ["a baseRevision beyond the column", { baseRevision: 2_147_483_648, content: {} }],
    ["no content", { baseRevision: null }],
    ["null content", { baseRevision: null, content: null }],
    ["an array content", { baseRevision: null, content: [] }],
    ["a string content", { baseRevision: null, content: "{}" }],
    ["an unknown member", { baseRevision: null, content: {}, base_revision: 1 }],
    ["a numeric deviceName", { baseRevision: null, content: {}, deviceName: 1 }],
    [
      "a clientVersion over 64 characters",
      { baseRevision: null, content: {}, clientVersion: "1".repeat(65) },
    ],
  ])("rejects a body with %s", async (_, body) => {
    const response = await put("settings", body);

    expect(response.status).toBe(400);
    expect(await errorCodeOf(response)).toBe("invalidRequestBody");
    expect(memory.state.settingsSyncDocuments.size).toBe(0);
  });

  it("rejects a body that is not JSON", async () => {
    const response = await request("/settings", { method: "PUT", body: "{" });

    expect(response.status).toBe(400);
    expect(await errorCodeOf(response)).toBe("invalidRequestBody");
  });

  it("rejects content the server cannot serialize", async () => {
    // Nesting that fits in the body can still exhaust the serializer's stack.
    // The depth at which that happens belongs to the engine, so the failure
    // is simulated for one marked document.
    const stringify = JSON.stringify;
    vi.spyOn(JSON, "stringify").mockImplementation(((value: unknown, ...rest: unknown[]) => {
      if (typeof value === "object" && value !== null && "unserializable" in value) {
        throw new RangeError("Maximum call stack size exceeded");
      }
      return (stringify as (...args: unknown[]) => string)(value, ...rest);
    }) as typeof JSON.stringify);
    const body = stringify({ baseRevision: null, content: { unserializable: true } });

    const response = await request("/settings", { method: "PUT", body });

    expect(response.status).toBe(400);
    expect(await errorCodeOf(response)).toBe("invalidRequestBody");
    expect(memory.state.settingsSyncDocuments.size).toBe(0);
  });

  it.each([
    ["over 80 characters", "x".repeat(81)],
    ["a line break", "Studio\nPC"],
    ["a control character", "Studio\u0007PC"],
    ["only whitespace", "   "],
  ])("rejects a deviceName with %s", async (_, deviceName) => {
    const response = await put("settings", { baseRevision: null, content: {}, deviceName });

    expect(response.status).toBe(400);
    expect(await errorCodeOf(response)).toBe("invalidRequestBody");
  });

  it("accepts an 80-character deviceName and null optional members", async () => {
    expect(
      (
        await put("settings", {
          baseRevision: null,
          content: {},
          deviceName: "x".repeat(80),
          clientVersion: "1".repeat(64),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await put("keymap", {
          baseRevision: null,
          content: {},
          deviceName: null,
          clientVersion: null,
        })
      ).status,
    ).toBe(200);
    expect(await (await request("/keymap")).json()).toMatchObject({
      deviceName: null,
      clientVersion: null,
    });
  });

  it("accepts a document of exactly 256 KiB and rejects one byte more", async () => {
    const atLimit = await put("settings", {
      baseRevision: null,
      content: documentOfBytes(MAX_SETTINGS_SYNC_DOCUMENT_BYTES),
    });
    expect(atLimit.status).toBe(200);
    const { revision } = await atLimit.json();
    expect(await (await request("")).json()).toMatchObject({
      documents: [{ name: "settings", size: MAX_SETTINGS_SYNC_DOCUMENT_BYTES }],
    });

    const overLimit = await put("settings", {
      baseRevision: revision,
      content: documentOfBytes(MAX_SETTINGS_SYNC_DOCUMENT_BYTES + 1),
    });
    expect(overLimit.status).toBe(413);
    expect(await errorCodeOf(overLimit)).toBe("settingsSyncDocumentTooLarge");
    expect(await (await request("/settings")).json()).toMatchObject({ revision });
  });

  it("measures the document in UTF-8 bytes, not characters", async () => {
    const overhead = JSON.stringify({ v: "" }).length;
    const characters = Math.ceil((MAX_SETTINGS_SYNC_DOCUMENT_BYTES - overhead + 1) / 3);
    const content = { v: "あ".repeat(characters) };
    expect(JSON.stringify(content).length).toBeLessThan(MAX_SETTINGS_SYNC_DOCUMENT_BYTES);

    const response = await put("settings", { baseRevision: null, content });

    expect(response.status).toBe(413);
    expect(await errorCodeOf(response)).toBe("settingsSyncDocumentTooLarge");
  });

  it.each([
    ["a declared length", true],
    ["a streamed body", false],
  ])("rejects a body over the request cap with %s", async (_, declared) => {
    const body = JSON.stringify({
      baseRevision: null,
      content: documentOfBytes(MAX_SETTINGS_SYNC_REQUEST_BYTES),
    });

    const response = await request("/settings", {
      method: "PUT",
      body,
      headers: declared ? { "content-length": String(body.length) } : {},
    });

    expect(response.status).toBe(413);
    expect(await errorCodeOf(response)).toBe("settingsSyncDocumentTooLarge");
    expect(memory.state.settingsSyncDocuments.size).toBe(0);
  });

  it(`limits each user to ${SETTINGS_SYNC_DOCUMENT_LIMIT} documents`, async () => {
    const revisions: number[] = [];
    for (let index = 0; index < SETTINGS_SYNC_DOCUMENT_LIMIT; index++) {
      revisions.push(await create(`doc-${index}`, {}));
    }

    const extra = await put("doc-extra", { baseRevision: null, content: {} });
    expect(extra.status).toBe(409);
    expect(await errorCodeOf(extra)).toBe("settingsSyncDocumentLimitReached");

    // The limit is about creating: existing documents stay writable, and an
    // existing name is still reported as the conflict it is.
    expect((await put("doc-3", { baseRevision: revisions[3], content: { a: 1 } })).status).toBe(
      200,
    );
    const existing = await put("doc-3", { baseRevision: null, content: {} });
    expect(existing.status).toBe(409);
    expect(await errorCodeOf(existing)).toBe("settingsSyncConflict");

    expect((await put("doc-extra", { baseRevision: null, content: {} }, OTHER)).status).toBe(200);
    await request("", { method: "DELETE" });
    expect((await put("doc-extra", { baseRevision: null, content: {} })).status).toBe(200);
  });

  it(`limits each user to ${SETTINGS_SYNC_TEMPLATE_DOCUMENT_LIMIT} template documents`, async () => {
    const revisions: number[] = [];
    for (let index = 0; index < SETTINGS_SYNC_TEMPLATE_DOCUMENT_LIMIT; index++) {
      revisions.push(await create(`tpl-${index}`, {}));
    }

    const extra = await put("tpl-extra", { baseRevision: null, content: {} });
    expect(extra.status).toBe(409);
    expect(await errorCodeOf(extra)).toBe("settingsSyncDocumentLimitReached");

    expect((await put("tpl-3", { baseRevision: revisions[3], content: { a: 1 } })).status).toBe(
      200,
    );
    const existing = await put("tpl-3", { baseRevision: null, content: {} });
    expect(existing.status).toBe(409);
    expect(await errorCodeOf(existing)).toBe("settingsSyncConflict");

    expect((await put("tpl-extra", { baseRevision: null, content: {} }, OTHER)).status).toBe(200);
    // Deleting a template makes room for the next one.
    expect((await request("/tpl-3", { method: "DELETE" })).status).toBe(204);
    expect((await put("tpl-extra", { baseRevision: null, content: {} })).status).toBe(200);
  });

  it("counts template documents apart from the other documents", async () => {
    for (let index = 0; index < SETTINGS_SYNC_DOCUMENT_LIMIT; index++) {
      await create(`doc-${index}`, {});
    }
    // The other documents are at their limit, and templates still have theirs.
    for (let index = 0; index < SETTINGS_SYNC_TEMPLATE_DOCUMENT_LIMIT; index++) {
      await create(`tpl-${index}`, {});
    }
    for (const name of ["doc-extra", "tpl-extra"]) {
      const response = await put(name, { baseRevision: null, content: {} });
      expect(response.status, name).toBe(409);
      expect(await errorCodeOf(response)).toBe("settingsSyncDocumentLimitReached");
    }
    expect((await (await request("")).json()).documents).toHaveLength(
      SETTINGS_SYNC_DOCUMENT_LIMIT + SETTINGS_SYNC_TEMPLATE_DOCUMENT_LIMIT,
    );

    // A freed slot belongs to the kind of the deleted document.
    expect((await request("/tpl-0", { method: "DELETE" })).status).toBe(204);
    expect((await put("doc-extra", { baseRevision: null, content: {} })).status).toBe(409);
    expect((await put("tpl-extra", { baseRevision: null, content: {} })).status).toBe(200);
    expect((await request("/doc-0", { method: "DELETE" })).status).toBe(204);
    expect((await put("tpl-more", { baseRevision: null, content: {} })).status).toBe(409);
    expect((await put("doc-extra", { baseRevision: null, content: {} })).status).toBe(200);
  });

  it("takes only a name that starts with tpl- for a template document", async () => {
    const lookalikes = ["tpl", "tplx", "tpl0", "template", "x-tpl-1"];
    for (const name of lookalikes) await create(name, {});
    for (let index = lookalikes.length; index < SETTINGS_SYNC_DOCUMENT_LIMIT; index++) {
      await create(`doc-${index}`, {});
    }

    // The lookalikes counted as other documents, and one more would too.
    for (const name of ["doc-extra", "tpl1"]) {
      const response = await put(name, { baseRevision: null, content: {} });
      expect(response.status, name).toBe(409);
      expect(await errorCodeOf(response)).toBe("settingsSyncDocumentLimitReached");
    }
    for (const name of ["tpl-", "tpl-1"]) {
      expect((await put(name, { baseRevision: null, content: {} })).status, name).toBe(200);
    }
  });

  it("keeps another user from reading or overwriting a document", async () => {
    const revision = await create("settings", { owner: true });

    const read = await request("/settings", { userId: OTHER });
    expect(read.status).toBe(404);
    // Even the owner's current revision does not reach the owner's document.
    const overwrite = await put(
      "settings",
      { baseRevision: revision, content: { owner: false } },
      OTHER,
    );
    expect(overwrite.status).toBe(409);
    expect(await errorCodeOf(overwrite)).toBe("settingsSyncConflict");
    expect(await (await request("", { userId: OTHER })).json()).toEqual({ documents: [] });

    // The same name is a separate document for the other user.
    expect(
      (await put("settings", { baseRevision: null, content: { other: true } }, OTHER)).status,
    ).toBe(200);
    expect(await (await request("/settings")).json()).toMatchObject({
      revision,
      content: { owner: true },
    });
  });

  it("forbids caching every response", async () => {
    const revision = await create("settings", {});
    const responses = [
      await request(""),
      await request("/settings"),
      await put("settings", { baseRevision: revision, content: {} }),
      await put("settings", { baseRevision: revision, content: {} }),
      await request("/missing"),
      await request("/Invalid"),
      await put("large", {
        baseRevision: null,
        content: documentOfBytes(MAX_SETTINGS_SYNC_DOCUMENT_BYTES + 1),
      }),
      await request("/missing", { method: "DELETE" }),
      await request("/settings", { method: "DELETE" }),
      await request("", { method: "DELETE" }),
    ];

    expect(responses.map((response) => response.status)).toEqual([
      200, 200, 200, 409, 404, 400, 413, 404, 204, 204,
    ]);
    for (const response of responses) {
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("Vary")).toBe("Authorization");
    }
  });
});
