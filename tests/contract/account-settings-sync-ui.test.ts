// @vitest-environment happy-dom
import { mkdirSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act } from "../../apps/web/node_modules/react";
import { createRoot, type Root } from "../../apps/web/node_modules/react-dom/client";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  remove: vi.fn(),
  deleteAll: vi.fn(),
}));
vi.mock("@/lib/auth-guard", () => ({ authOrSignIn: async () => ({ user: { id: "owner" } }) }));
vi.mock("@beutl/db", () => ({
  retrieveAccountsWithIdToken: async () => [],
  getPasskeysByUserId: async () => [],
  listNativeDevices: async () => [],
  listRemoteDevices: async () => [],
  listSettingsSyncDocuments: mocks.list,
  getSettingsSyncDocument: mocks.get,
}));
vi.mock("../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/components", () => ({
  Form: () => null,
  List: () => null,
  PasskeysList: () => null,
}));
vi.mock(
  "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/api-key-actions",
  () => ({
    retrieveRepositoryApiKeys: async () => ({
      success: true,
      data: { keys: [], git: { available: true, repositories: [] } },
    }),
    createApiKey: vi.fn(),
    revokeApiKey: vi.fn(),
  }),
);
vi.mock(
  "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/settings-sync-actions",
  () => ({
    removeEnvironment: mocks.remove,
    deleteAllSyncedData: mocks.deleteAll,
  }),
);
import Page from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/page";

const STUDIO = "5b0d5c1e-6f0a-4a57-9a51-0a4a3f6f1c01";
const LAPTOP = "c2a1c7de-0f1b-4f0e-8a44-3d5b8f2e9b02";

function summary(name: string, size: number, updatedAt: string, deviceName: string | null) {
  return {
    name,
    revision: 7,
    size,
    updatedAt: new Date(updatedAt),
    deviceName,
    clientVersion: "2.0.0-preview.17",
  };
}
// In name order, as the store lists them.
const documents = [
  summary("browser", 2_048, "2026-11-20T03:10:00Z", "Studio PC"),
  summary("color-palettes", 5_300, "2026-11-12T11:00:00Z", "MacBook Pro"),
  summary("environments", 412, "2026-12-01T09:30:00Z", "Studio PC"),
  summary("keymap", 1_843, "2026-10-04T08:15:00Z", null),
  summary("plugin-notes", 120, "2026-11-02T00:00:00Z", "Studio PC"),
  summary("settings", 12_690, "2026-12-01T09:30:00Z", "Studio PC"),
  summary("tpl-intro", 40_000, "2026-11-28T10:00:00Z", "Studio PC"),
  summary("tpl-lower-third", 22_500, "2026-11-30T21:05:00Z", "MacBook Pro"),
  summary("tpl-outro", 18_000, "2026-11-29T10:00:00Z", "Studio PC"),
];
const environments = {
  schema: 1,
  environments: {
    [STUDIO]: {
      name: "Studio PC",
      os: "Windows",
      clientVersion: "2.0.0-preview.17",
      registeredAt: "2026-09-14T02:00:00Z",
      lastSyncAt: "2026-12-01T09:30:00Z",
    },
    [LAPTOP]: {
      name: "MacBook Pro",
      os: "OSX",
      clientVersion: "2.0.0-preview.16",
      registeredAt: "2026-10-02T05:00:00Z",
      lastSyncAt: "2026-11-30T21:05:00Z",
    },
  },
};

const expected = {
  en: {
    empty: "Nothing is synced.",
    rows: [
      ["Settings", "12.39 KiB · Last changed Dec 1, 2026 from Studio PC"],
      ["Keymap", "1.8 KiB · Last changed Oct 4, 2026"],
      ["Color palettes", "5.18 KiB · Last changed Nov 12, 2026 from MacBook Pro"],
      ["Browser bookmarks and settings", "2 KiB · Last changed Nov 20, 2026 from Studio PC"],
      // The three templates together, changed last from the MacBook.
      ["Templates (3)", "78.61 KiB · Last changed Nov 30, 2026 from MacBook Pro"],
      ["plugin-notes", "120 Bytes · Last changed Nov 2, 2026 from Studio PC"],
    ],
    environments: [
      ["Studio PC", "Windows · Beutl 2.0.0-preview.17 · Last synced Dec 1, 2026"],
      ["MacBook Pro", "macOS · Beutl 2.0.0-preview.16 · Last synced Nov 30, 2026"],
    ],
    remove: "Remove",
    removeConfirm: "Remove “MacBook Pro”?",
    removeFailed: "Could not remove the environment. Try again.",
    deleteAll: "Delete all synced data",
    deleteAllFailed: "Could not delete the synced data. Try again.",
  },
  ja: {
    empty: "同期されているデータはありません。",
    rows: [
      ["設定", "12.39 KiB · 最終変更 2026/12/01（Studio PC）"],
      ["キーマップ", "1.8 KiB · 最終変更 2026/10/04"],
      ["カラーパレット", "5.18 KiB · 最終変更 2026/11/12（MacBook Pro）"],
      ["ブラウザーのブックマークと設定", "2 KiB · 最終変更 2026/11/20（Studio PC）"],
      ["テンプレート（3件）", "78.61 KiB · 最終変更 2026/11/30（MacBook Pro）"],
      ["plugin-notes", "120 Bytes · 最終変更 2026/11/02（Studio PC）"],
    ],
    environments: [
      ["Studio PC", "Windows · Beutl 2.0.0-preview.17 · 最終同期 2026/12/01"],
      ["MacBook Pro", "macOS · Beutl 2.0.0-preview.16 · 最終同期 2026/11/30"],
    ],
    remove: "削除",
    removeConfirm: "「MacBook Pro」を削除しますか？",
    removeFailed: "環境を削除できませんでした。もう一度お試しください。",
    deleteAll: "同期データをすべて削除",
    deleteAllFailed: "同期データを削除できませんでした。もう一度お試しください。",
  },
} as const;

describe("settings sync on the account security page", () => {
  let root: Root, container: HTMLDivElement;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mocks.list.mockResolvedValue(documents);
    mocks.get.mockResolvedValue({ ...documents[2], content: JSON.stringify(environments) });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function render(lang: string) {
    const page = await Page({
      params: Promise.resolve({ lang }),
      searchParams: Promise.resolve({}),
    });
    await act(() => root.render(page));
    return container.querySelector<HTMLElement>(
      'section[aria-labelledby="settings-sync-heading"]',
    )!;
  }
  const pairs = (list: Element | undefined) =>
    [...(list?.children ?? [])].map((item) =>
      [...item.querySelectorAll("p")].map((line) => line.textContent),
    );
  const lists = (section: HTMLElement) => [...section.querySelectorAll("ul")];
  const buttons = (scope: ParentNode) => [...scope.querySelectorAll("button")];
  const click = (button: HTMLButtonElement) => act(async () => button.click());
  // Opens the confirmation of one of the section's buttons. Its own buttons are Cancel, then the action.
  async function confirmationOf(button: HTMLButtonElement) {
    await click(button);
    return document.querySelector<HTMLElement>('[role="alertdialog"]')!;
  }
  // A page of its own for a screenshot of the section.
  function preview(name: string, lang: string, html: string) {
    const directory = process.env.BEUTL_SETTINGS_SYNC_PREVIEW;
    if (!directory) return;
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      `${directory}/${name}-${lang}.html`,
      `<!doctype html><html lang="${lang}" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="style.css"></head><body class="bg-background text-foreground antialiased"><main class="mx-auto w-full max-w-6xl px-4 py-6 md:px-6 md:py-8">${html}</main></body></html>`,
    );
  }

  for (const lang of ["ja", "en"] as const) {
    const text = expected[lang];

    it(`says that nothing is synced and offers no action (${lang})`, async () => {
      mocks.list.mockResolvedValue([]);

      const section = await render(lang);

      expect([...section.querySelectorAll("p")].map((line) => line.textContent)).toEqual([
        text.empty,
      ]);
      expect(lists(section)).toHaveLength(0);
      expect(buttons(section)).toHaveLength(0);
      expect(mocks.list).toHaveBeenCalledWith("owner");
      // Without an environments document there is no content to read.
      expect(mocks.get).not.toHaveBeenCalled();
      preview("empty", lang, section.outerHTML);
    });

    it(`lists the synced data by category and the environments (${lang})`, async () => {
      const section = await render(lang);

      expect(section.textContent).not.toMatch(/account:|\{\{\w+\}\}/);
      const [data, listed] = lists(section);
      // `environments` is not a row; it is the list below.
      expect(pairs(data)).toEqual(text.rows);
      expect(pairs(listed)).toEqual(text.environments);
      expect(buttons(section).map((button) => button.textContent)).toEqual([
        text.remove,
        text.remove,
        text.deleteAll,
      ]);
      expect(section.querySelector('[role="alert"]')).toBeNull();
      expect(mocks.get).toHaveBeenCalledWith("owner", "environments");
      preview("synced", lang, section.outerHTML);
    });

    it(`removes an environment after a confirmation and shows the data as it is then (${lang})`, async () => {
      const section = await render(lang);
      mocks.remove.mockResolvedValue({
        success: true,
        overview: {
          hasData: true,
          rows: [
            {
              id: "settings",
              category: "settings",
              count: 1,
              size: 9_000,
              updatedAt: "2026-12-02T01:00:00.000Z",
              deviceName: null,
            },
          ],
          environments: [
            { id: STUDIO, name: "Studio PC", os: "Windows", clientVersion: null, lastSyncAt: null },
          ],
        },
      });

      const dialog = await confirmationOf(buttons(section)[1]);
      expect(dialog.querySelector("h2")?.textContent).toBe(text.removeConfirm);
      expect(dialog.textContent).not.toMatch(/account:|\{\{\w+\}\}/);
      preview("remove", lang, document.body.innerHTML);
      // Nothing happens before the confirmation.
      expect(mocks.remove).not.toHaveBeenCalled();
      await click(buttons(dialog)[1]);

      expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(LAPTOP);
      const [data, listed] = lists(section);
      expect(pairs(data)).toHaveLength(1);
      expect(pairs(listed).map(([name]) => name)).toEqual(["Studio PC"]);
      expect(section.querySelector('[role="alert"]')).toBeNull();
    });

    it(`keeps the list and reports a removal that failed (${lang})`, async () => {
      const section = await render(lang);

      for (const outcome of [
        () => mocks.remove.mockResolvedValueOnce({ success: false }),
        () => mocks.remove.mockRejectedValueOnce(new Error("network")),
      ]) {
        outcome();
        await click(buttons(await confirmationOf(buttons(section)[0]))[1]);

        expect(section.querySelector('[role="alert"]')?.textContent).toBe(text.removeFailed);
        expect(pairs(lists(section)[1])).toEqual(text.environments);
        // The buttons work again for a retry.
        expect(buttons(section).every((button) => !button.disabled)).toBe(true);
      }
      expect(mocks.remove).toHaveBeenNthCalledWith(2, STUDIO);
      preview("failed", lang, section.outerHTML);
    });

    it(`deletes all synced data after a confirmation (${lang})`, async () => {
      const section = await render(lang);
      mocks.deleteAll.mockResolvedValueOnce({ success: false });

      const dialog = await confirmationOf(buttons(section)[2]);
      preview("delete-all", lang, document.body.innerHTML);
      expect(mocks.deleteAll).not.toHaveBeenCalled();
      await click(buttons(dialog)[1]);
      expect(section.querySelector('[role="alert"]')?.textContent).toBe(text.deleteAllFailed);
      expect(lists(section)).toHaveLength(2);

      mocks.deleteAll.mockResolvedValueOnce({
        success: true,
        overview: { hasData: false, rows: [], environments: [] },
      });
      await click(buttons(await confirmationOf(buttons(section)[2]))[1]);

      expect(mocks.deleteAll).toHaveBeenCalledTimes(2);
      expect(section.textContent).toContain(text.empty);
      expect(section.querySelector('[role="alert"]')).toBeNull();
      expect(lists(section)).toHaveLength(0);
      expect(buttons(section)).toHaveLength(0);
    });

    it.each([
      ["a newer schema", JSON.stringify({ ...environments, schema: 2 })],
      [
        "environments that are not an object",
        JSON.stringify({ schema: 1, environments: ["Studio PC"] }),
      ],
      ["content that is not an object", "[]"],
      ["content that is not JSON", "{"],
    ])(`shows no environment and no error for a document with %s (${lang})`, async (_, content) => {
      mocks.get.mockResolvedValue({ ...documents[2], content });

      const section = await render(lang);

      expect(lists(section)).toHaveLength(1);
      expect(pairs(lists(section)[0])).toEqual(text.rows);
      expect(section.querySelector('[role="alert"]')).toBeNull();
      // Deleting everything needs no reading.
      expect(buttons(section).map((button) => button.textContent)).toEqual([text.deleteAll]);
    });
  }

  it("lists the environments of an account that syncs no category", async () => {
    mocks.list.mockResolvedValue([documents[2]]);

    const section = await render("en");

    expect([...section.querySelectorAll("h4")].map((heading) => heading.textContent)).toEqual([
      "Environments",
    ]);
    expect(pairs(lists(section)[0])).toEqual(expected.en.environments);
    expect(buttons(section)).toHaveLength(3);
  });

  it("shows what an entry has when members are missing", async () => {
    mocks.get.mockResolvedValue({
      ...documents[2],
      content: JSON.stringify({
        environments: { [STUDIO]: {}, [LAPTOP]: { name: "Render node", os: "Linux" } },
      }),
    });

    const section = await render("en");

    expect(pairs(lists(section)[1])).toEqual([
      [STUDIO, "Not synced yet"],
      ["Render node", "Linux · Not synced yet"],
    ]);
  });
});
