// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act } from "../../apps/web/node_modules/react";
import { createRoot, type Root } from "../../apps/web/node_modules/react-dom/client";

const mocks = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn(), rename: vi.fn() }));
vi.mock("@/lib/auth-guard", () => ({
  authOrSignIn: async () => ({ user: { id: "owner" } }),
  getAuthoritativeSession: async () => ({ user: { id: "owner" } }),
}));
vi.mock("@beutl/db", () => ({
  retrieveAccountsWithIdToken: async () => [],
  getPasskeysByUserId: async () => [],
  listNativeDevices: async () => [],
  listRemoteDevices: mocks.list,
  deleteRemoteDevice: mocks.remove,
  renameRemoteDevice: mocks.rename,
  normalizeRemoteDeviceName: (value: unknown) => {
    if (typeof value !== "string") return null;
    const name = value.trim();
    return name && name.length <= 100 && !/\p{Cc}/u.test(name) ? name : null;
  },
  listSettingsSyncDocuments: async () => [],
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
  () => ({ removeEnvironment: vi.fn(), deleteAllSyncedData: vi.fn() }),
);
import {
  removeRemoteDevice,
  renameRemoteDevice,
} from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/remote-device-actions";
import Page from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/page";

const DESKTOP = {
  fingerprint: "a".repeat(43),
  role: "host" as const,
  name: "Studio Mac",
  platform: "macOS 26.1",
  version: "2.0.0",
  lastSeenAt: new Date("2026-12-11T00:00:00.000Z"),
};
const PHONE = {
  fingerprint: "b".repeat(43),
  role: "client" as const,
  name: "iPhone",
  platform: "iOS 26.2",
  version: "2.0.1",
  lastSeenAt: new Date("2026-12-10T00:00:00.000Z"),
};

const expected = {
  en: {
    title: "Remote control",
    empty: "No devices have connected for remote control.",
    desktop: ["Studio Mac", "Beutl Desktop · macOS 26.1 2.0.0", "Last seen Dec 11, 2026"],
    phone: ["iPhone", "Beutl Mobile · iOS 26.2 2.0.1", "Last seen Dec 10, 2026"],
    rename: "Rename",
    renameTitle: "Rename device",
    name: "Name",
    save: "Save",
    remove: "Remove",
    confirm: "Remove “iPhone”?",
    failed: "Could not remove the device. Try again.",
    renameFailed: "Could not rename the device. Try again.",
  },
  ja: {
    title: "リモートコントロール",
    empty: "リモートコントロールに接続した端末はありません。",
    desktop: ["Studio Mac", "Beutl Desktop · macOS 26.1 2.0.0", "最終接続 2026/12/11"],
    phone: ["iPhone", "Beutl Mobile · iOS 26.2 2.0.1", "最終接続 2026/12/10"],
    rename: "名前を変更",
    renameTitle: "端末名を変更",
    name: "名前",
    save: "保存",
    remove: "削除",
    confirm: "「iPhone」を削除しますか？",
    failed: "端末を削除できませんでした。もう一度お試しください。",
    renameFailed: "端末名を変更できませんでした。もう一度お試しください。",
  },
} as const;

describe("remote control devices on the account security page", () => {
  let root: Root, container: HTMLDivElement;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mocks.list.mockResolvedValue([DESKTOP, PHONE]);
    mocks.remove.mockResolvedValue(true);
    mocks.rename.mockResolvedValue({
      fingerprint: DESKTOP.fingerprint,
      name: DESKTOP.name,
      customName: "Renamed",
    });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function render(lang: string) {
    const page = await Page({
      params: Promise.resolve({ lang }),
      searchParams: Promise.resolve({}),
    });
    await act(() => root.render(page));
    return container.querySelector<HTMLElement>(
      'section[aria-labelledby="remote-devices-heading"]',
    )!;
  }
  const lines = (element: Element) =>
    [...element.querySelectorAll("p")].map((line) => line.textContent);
  const rows = (section: HTMLElement) => [...section.querySelectorAll("div.flex.flex-wrap")];
  const rowOf = (section: HTMLElement, name: string) =>
    rows(section).find((row) => row.textContent?.includes(name))!;
  const click = (button: HTMLButtonElement) => act(async () => button.click());
  const buttonWithText = (parent: Element, text: string) =>
    [...parent.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === text,
    )!;

  for (const lang of ["en", "ja"] as const) {
    it(`lists desktops and phones, and says what removal does (${lang})`, async () => {
      const section = await render(lang);
      expect(section.querySelector("h3")?.textContent).toBe(expected[lang].title);
      expect(lines(section)).toEqual(
        expect.arrayContaining([expected[lang].desktop, expected[lang].phone].flat()),
      );
      expect(section.textContent).toContain(
        lang === "ja"
          ? "Beutl Web から忘れられるだけで"
          : "Removing a device here only forgets it in Beutl Web",
      );
      expect(
        [...rowOf(section, "iPhone").querySelectorAll("button")].map(
          (button) => button.textContent,
        ),
      ).toContain(expected[lang].rename);
    });

    it(`shows no devices as an empty list (${lang})`, async () => {
      mocks.list.mockResolvedValue([]);
      const section = await render(lang);
      expect(section.textContent).toContain(expected[lang].empty);
      expect(rows(section)).toEqual([]);
    });
  }

  it("removes one after the confirmation, and keeps it when the removal fails", async () => {
    const section = await render("en");
    const phone = rowOf(section, "iPhone");
    await click(buttonWithText(phone, expected.en.remove));
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain(expected.en.confirm);
    expect(dialog.textContent).toContain(
      "This only forgets the device in Beutl Web. It appears again the next time it connects.",
    );
    const buttons = [...dialog.querySelectorAll("button")];
    expect(buttons[0].textContent).toBe("Cancel");
    expect(buttons[1].textContent).toBe(expected.en.remove);
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.remove.mockRejectedValue(new Error("database unavailable"));
    await click(buttons[1]);
    expect(mocks.remove).toHaveBeenCalledWith("owner", PHONE.fingerprint);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(expected.en.failed);
    expect(rowOf(section, "iPhone")).toBeTruthy();

    mocks.remove.mockResolvedValue(true);
    await click(buttonWithText(rowOf(section, "iPhone"), expected.en.remove));
    await click(
      document.querySelector<HTMLElement>('[role="alertdialog"]')!.querySelectorAll("button")[1],
    );
    expect(rows(section).map((row) => row.textContent)).toEqual([
      expect.stringContaining("Studio Mac"),
    ]);
  });

  it("treats a device another tab already forgot as removed", async () => {
    mocks.remove.mockResolvedValue(false);
    const section = await render("en");
    await click(buttonWithText(rowOf(section, "iPhone"), expected.en.remove));
    await click(
      document.querySelector<HTMLElement>('[role="alertdialog"]')!.querySelectorAll("button")[1],
    );
    expect(mocks.remove).toHaveBeenCalledWith("owner", PHONE.fingerprint);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(rows(section).map((row) => row.textContent)).toEqual([
      expect.stringContaining("Studio Mac"),
    ]);
  });

  it("shows punctuation in a device name as text in the confirmation", async () => {
    mocks.list.mockResolvedValue([{ ...DESKTOP, name: "Studio & Phone" }]);
    const section = await render("en");
    await click(buttonWithText(rowOf(section, "Studio & Phone"), expected.en.remove));
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("Remove “Studio & Phone”?");
    expect(dialog.textContent).not.toContain("&amp;");
  });

  it("renames a device, and keeps the dialog open when renaming fails", async () => {
    const section = await render("en");
    await click(buttonWithText(rowOf(section, "Studio Mac"), expected.en.rename));
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain(expected.en.renameTitle);
    expect(dialog.textContent).toContain(expected.en.name);
    const input = dialog.querySelector<HTMLInputElement>("#remote-device-name")!;
    expect(input.value).toBe("Studio Mac");
    expect(input.maxLength).toBe(100);

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Studio & Mac");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.rename.mockRejectedValue(new Error("database unavailable"));
    await click(buttonWithText(dialog, expected.en.save));
    expect(mocks.rename).toHaveBeenCalledWith("owner", DESKTOP.fingerprint, "Studio & Mac");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(expected.en.renameFailed);
    expect(rowOf(section, "Studio Mac")).toBeTruthy();

    mocks.rename.mockResolvedValue({
      fingerprint: DESKTOP.fingerprint,
      name: DESKTOP.name,
      customName: "Studio & Mac",
    });
    await click(buttonWithText(dialog, expected.en.save));
    expect(rowOf(section, "Studio & Mac")).toBeTruthy();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("refuses a fingerprint that is not a SHA-256 digest", async () => {
    expect(await removeRemoteDevice("not-a-fingerprint")).toEqual({ success: false });
    expect(await renameRemoteDevice("not-a-fingerprint", "New name")).toEqual({ success: false });
    expect(await renameRemoteDevice(PHONE.fingerprint, "   ")).toEqual({ success: false });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.rename).not.toHaveBeenCalled();
  });
});
