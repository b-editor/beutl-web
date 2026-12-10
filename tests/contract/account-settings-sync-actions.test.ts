import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  getSettingsSyncDocument,
  listSettingsSyncDocuments,
  putSettingsSyncDocumentWithRevision,
  setDbProvider,
} from "@beutl/db";
import { createInMemoryPrisma } from "../stubs/in-memory-prisma";

const mocks = vi.hoisted(() => ({ authenticated: vi.fn(), signedIn: true }));
vi.mock("@/lib/auth-guard", () => ({ authenticated: mocks.authenticated }));

import {
  deleteAllSyncedData,
  removeEnvironment,
} from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/settings-sync-actions";

const OWNER = "settings-sync-owner";
const OTHER = "settings-sync-other";
const STUDIO = "5b0d5c1e-6f0a-4a57-9a51-0a4a3f6f1c01";
const LAPTOP = "c2a1c7de-0f1b-4f0e-8a44-3d5b8f2e9b02";
const TABLET = "9d3e2f4a-7b6c-4d5e-8f90-a1b2c3d4e503";

const environments = {
  schema: 1,
  environments: {
    [STUDIO]: { name: "Studio PC", os: "Windows", lastSyncAt: "2026-12-01T09:30:00Z" },
    [LAPTOP]: { name: "Laptop", os: "OSX", lastSyncAt: "2026-11-30T21:05:00Z" },
  },
};
const settings = {
  schema: 1,
  values: {
    "View.Theme": { default: "Dark", environments: { [LAPTOP]: "Light", [STUDIO]: "Dark" } },
    "Editor.CachePath": { environments: { [LAPTOP]: "/Users/me/cache" } },
    "View.Language": { default: "ja-JP" },
  },
};
const withoutLaptop = {
  environments: {
    schema: 1,
    environments: { [STUDIO]: environments.environments[STUDIO] },
  },
  settings: {
    schema: 1,
    values: {
      "View.Theme": { default: "Dark", environments: { [STUDIO]: "Dark" } },
      "View.Language": { default: "ja-JP" },
    },
  },
};

function bytes(content: object) {
  return new TextEncoder().encode(JSON.stringify(content)).byteLength;
}

async function write(
  userId: string,
  name: string,
  content: object,
  baseRevision: number | null = null,
) {
  const result = await putSettingsSyncDocumentWithRevision({
    userId,
    name,
    baseRevision,
    content: JSON.stringify(content),
    size: bytes(content),
    deviceName: "Studio PC",
    clientVersion: "2.0.0-preview.17",
  });
  if (result.status !== "written") throw new Error(`Could not write ${name}: ${result.status}`);
  return result.revision;
}

async function stored(userId: string, name: string) {
  const document = await getSettingsSyncDocument(userId, name);
  return document && { ...document, content: JSON.parse(document.content) as unknown };
}

describe("settings sync dashboard actions", () => {
  let memory: ReturnType<typeof createInMemoryPrisma>;
  let table: ReturnType<typeof createInMemoryPrisma>["prisma"]["settingsSyncDocument"];

  beforeEach(() => {
    memory = createInMemoryPrisma();
    table = memory.prisma.settingsSyncDocument;
    setDbProvider(async () => memory.prisma as never);
    mocks.signedIn = true;
    mocks.authenticated.mockReset();
    mocks.authenticated.mockImplementation(async (run) =>
      mocks.signedIn
        ? run({ user: { id: OWNER } })
        : { success: false, message: "Unauthenticated" },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Makes the next `count` compare-and-set writes of a document lose.
  function loseWrites(name: string, count: number) {
    const updateMany = table.updateMany;
    let left = count;
    return vi.spyOn(table, "updateMany").mockImplementation(async (args) => {
      if (args.where?.name === name && left > 0) {
        left--;
        return { count: 0 };
      }
      return await updateMany(args);
    });
  }

  it("requires an authoritative session before touching any document", async () => {
    const provider = vi.fn(async () => memory.prisma as never);
    setDbProvider(provider);
    mocks.signedIn = false;

    expect(await removeEnvironment(LAPTOP)).toEqual({ success: false });
    expect(await deleteAllSyncedData()).toEqual({ success: false });

    expect(mocks.authenticated.mock.calls.map((call) => call[1])).toEqual([true, true]);
    expect(provider).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty id", ""],
    ["an id over 100 characters", "e".repeat(101)],
    ["an id that is not a string", 7 as unknown as string],
  ])("rejects %s without looking up the session", async (_, id) => {
    expect(await removeEnvironment(id)).toEqual({ success: false });
    expect(mocks.authenticated).not.toHaveBeenCalled();
  });

  it("removes the environment from both documents of the signed-in user only", async () => {
    const revisions = {
      environments: await write(OWNER, "environments", environments),
      settings: await write(OWNER, "settings", settings),
    };
    const others = {
      environments: await write(OTHER, "environments", environments),
      settings: await write(OTHER, "settings", settings),
    };

    const result = await removeEnvironment(LAPTOP);

    for (const name of ["environments", "settings"] as const) {
      expect(await stored(OWNER, name), name).toMatchObject({
        content: withoutLaptop[name],
        revision: revisions[name] + 1,
        size: bytes(withoutLaptop[name]),
        // The write came from no device.
        deviceName: null,
        clientVersion: null,
      });
      // The same environment id in another account is not this user's.
      expect(await stored(OTHER, name), name).toMatchObject({
        content: name === "environments" ? environments : settings,
        revision: others[name],
        deviceName: "Studio PC",
      });
    }
    // The answer is the data as it is now.
    expect(result).toEqual({
      success: true,
      overview: {
        hasData: true,
        rows: [
          {
            id: "settings",
            category: "settings",
            count: 1,
            size: bytes(withoutLaptop.settings),
            updatedAt: expect.any(String),
            deviceName: null,
          },
        ],
        environments: [
          {
            id: STUDIO,
            name: "Studio PC",
            os: "Windows",
            clientVersion: null,
            lastSyncAt: "2026-12-01T09:30:00.000Z",
          },
        ],
      },
    });
  });

  it("retries a write that lost to another one, against the content that won", async () => {
    const revisions = {
      environments: await write(OWNER, "environments", environments),
      settings: await write(OWNER, "settings", settings),
    };
    // Another environment syncs between this action's read and its write.
    const synced = {
      environments: {
        ...environments,
        environments: { ...environments.environments, [TABLET]: { name: "Tablet" } },
      },
      settings: {
        ...settings,
        values: { ...settings.values, "View.Scale": { environments: { [TABLET]: 1.5 } } },
      },
    };
    const findUnique = table.findUnique;
    const raced = new Set<string>();
    vi.spyOn(table, "findUnique").mockImplementation(async (args) => {
      const row = await findUnique(args);
      const name = args.where.userId_name.name as "environments" | "settings";
      if (!raced.has(name)) {
        raced.add(name);
        await write(OWNER, name, synced[name], revisions[name]);
      }
      return row;
    });

    expect(await removeEnvironment(LAPTOP)).toMatchObject({ success: true });

    expect(await stored(OWNER, "environments")).toMatchObject({
      content: {
        schema: 1,
        environments: { [STUDIO]: environments.environments[STUDIO], [TABLET]: { name: "Tablet" } },
      },
      revision: revisions.environments + 2,
    });
    expect(await stored(OWNER, "settings")).toMatchObject({
      content: {
        schema: 1,
        values: {
          ...withoutLaptop.settings.values,
          "View.Scale": { environments: { [TABLET]: 1.5 } },
        },
      },
      revision: revisions.settings + 2,
    });
  });

  it("gives up on an entry that keeps changing, before touching the values", async () => {
    const revisions = {
      environments: await write(OWNER, "environments", environments),
      settings: await write(OWNER, "settings", settings),
    };
    const updateMany = loseWrites("environments", Number.POSITIVE_INFINITY);

    expect(await removeEnvironment(LAPTOP)).toEqual({ success: false });

    // The first write and three retries.
    expect(updateMany).toHaveBeenCalledTimes(4);
    expect(await stored(OWNER, "environments")).toMatchObject({
      content: environments,
      revision: revisions.environments,
    });
    expect(await stored(OWNER, "settings")).toMatchObject({
      content: settings,
      revision: revisions.settings,
    });
  });

  it("finishes on a second call a removal that stopped between the documents", async () => {
    const revisions = {
      environments: await write(OWNER, "environments", environments),
      settings: await write(OWNER, "settings", settings),
    };
    loseWrites("settings", 4);

    expect(await removeEnvironment(LAPTOP)).toEqual({ success: false });

    // The entry is gone, so that environment stops; its values are still there.
    expect(await stored(OWNER, "environments")).toMatchObject({
      content: withoutLaptop.environments,
      revision: revisions.environments + 1,
    });
    expect(await stored(OWNER, "settings")).toMatchObject({
      content: settings,
      revision: revisions.settings,
    });

    expect(await removeEnvironment(LAPTOP)).toMatchObject({ success: true });

    // The entry was not written again.
    expect(await stored(OWNER, "environments")).toMatchObject({
      revision: revisions.environments + 1,
    });
    expect(await stored(OWNER, "settings")).toMatchObject({
      content: withoutLaptop.settings,
      revision: revisions.settings + 1,
    });
  });

  it("treats a missing document as nothing to change", async () => {
    expect(await removeEnvironment(LAPTOP)).toEqual({
      success: true,
      overview: { hasData: false, rows: [], environments: [] },
    });
    expect(await listSettingsSyncDocuments(OWNER)).toEqual([]);

    // Only one of the two documents exists.
    await write(OWNER, "settings", settings);
    expect(await removeEnvironment(LAPTOP)).toMatchObject({ success: true });
    expect(await stored(OWNER, "settings")).toMatchObject({ content: withoutLaptop.settings });
    expect(await stored(OWNER, "environments")).toBeNull();

    await deleteAllSyncedData();
    await write(OWNER, "environments", environments);
    expect(await removeEnvironment(LAPTOP)).toMatchObject({ success: true });
    expect(await stored(OWNER, "environments")).toMatchObject({
      content: withoutLaptop.environments,
    });
    expect(await stored(OWNER, "settings")).toBeNull();
  });

  it("writes nothing when the environment is in neither document", async () => {
    const revisions = {
      environments: await write(OWNER, "environments", environments),
      settings: await write(OWNER, "settings", settings),
    };

    expect(await removeEnvironment(TABLET)).toMatchObject({ success: true });

    for (const name of ["environments", "settings"] as const) {
      expect(await stored(OWNER, name), name).toMatchObject({
        revision: revisions[name],
        deviceName: "Studio PC",
      });
    }
  });

  it("changes nothing when the environments document is in a newer format", async () => {
    const newer = { ...environments, schema: 2 };
    const revisions = {
      environments: await write(OWNER, "environments", newer),
      settings: await write(OWNER, "settings", settings),
    };

    expect(await removeEnvironment(LAPTOP)).toEqual({ success: false });

    expect(await stored(OWNER, "environments")).toMatchObject({
      content: newer,
      revision: revisions.environments,
    });
    expect(await stored(OWNER, "settings")).toMatchObject({
      content: settings,
      revision: revisions.settings,
    });
  });

  it("removes the entry and leaves a settings document in a newer format as it is", async () => {
    const newer = { ...settings, schema: 2 };
    await write(OWNER, "environments", environments);
    const revision = await write(OWNER, "settings", newer);

    expect(await removeEnvironment(LAPTOP)).toMatchObject({
      success: true,
      overview: { environments: [{ id: STUDIO }] },
    });

    expect(await stored(OWNER, "environments")).toMatchObject({
      content: withoutLaptop.environments,
    });
    expect(await stored(OWNER, "settings")).toMatchObject({ content: newer, revision });
  });

  it("deletes all synced data of the signed-in user only", async () => {
    await write(OWNER, "environments", environments);
    await write(OWNER, "settings", settings);
    await write(OWNER, "tpl-intro", { schema: 1 });
    await write(OTHER, "settings", settings);

    expect(await deleteAllSyncedData()).toEqual({
      success: true,
      overview: { hasData: false, rows: [], environments: [] },
    });

    expect(await listSettingsSyncDocuments(OWNER)).toEqual([]);
    expect(await listSettingsSyncDocuments(OTHER)).toHaveLength(1);
    // Deleting nothing is still a success.
    expect(await deleteAllSyncedData()).toMatchObject({ success: true });
  });

  it("answers a database failure with a plain failure and logs no content", async () => {
    await write(OWNER, "environments", environments);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(table, "findUnique").mockRejectedValue(new Error(JSON.stringify(environments)));
    vi.spyOn(table, "deleteMany").mockRejectedValue(new Error("connection lost"));

    expect(await removeEnvironment(LAPTOP)).toEqual({ success: false });
    expect(await deleteAllSyncedData()).toEqual({ success: false });

    // The arguments themselves: JSON.stringify would leave out a logged Error's message and stack.
    expect(logged.mock.calls).toEqual([
      ["Settings sync action failed", { type: "Error" }],
      ["Settings sync action failed", { type: "Error" }],
    ]);
  });
});
