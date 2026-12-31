import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { availableLanguages } from "@beutl/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  retrievePackage: vi.fn(),
  retrievePublisher: vi.fn(),
  getSdkPackage: vi.fn(),
  renderSocialCard: vi.fn(),
  getCloudflareContext: vi.fn(),
}));
vi.mock("@/lib/store-utils", () => ({ retrievePackage: mocks.retrievePackage }));
vi.mock("../../apps/web/src/app/[lang]/(store)/publishers/[name]/actions", () => ({
  retrievePublisher: mocks.retrievePublisher,
}));
vi.mock("@/lib/sdk-package", () => ({
  getSdkPackage: mocks.getSdkPackage,
  sdkPackageSummary: () => ({ title: "Beutl.Engine", description: "Rendering engine" }),
}));
vi.mock("@/lib/db/with-own-db", () => ({ withOwnDb: (work: () => unknown) => work() }));
vi.mock("@/lib/social-card-image", () => ({ renderSocialCard: mocks.renderSocialCard }));
vi.mock("@beutl/next/cloudflare-context", () => ({
  getCloudflareContext: mocks.getCloudflareContext,
}));

import { GET } from "../../apps/web/src/app/api/og/[lang]/[kind]/[name]/route";
import { defaultOgImages } from "@/lib/default-og-image";
import {
  packageCard,
  publisherCard,
  sdkPackageCard,
  socialCardImages,
  socialCardVersion,
} from "@/lib/social-card";

const PACKAGE = {
  name: "Beutl.Extensions.Sample",
  displayName: "集中線",
  shortDescription: "集中線を描く拡張機能",
  iconFileUrl: "/api/contents/icon",
  PackageScreenshot: [{ url: "/api/contents/screenshot" }],
};
const PNG = new Uint8Array([1, 2, 3]).buffer;

let stored: Map<string, Response>;
let pending: Promise<unknown>[];

const get = (path: string) => {
  const [lang, kind, name] = path.split("?")[0].split("/");
  return GET(new Request(`https://beutl.example/api/og/${path}`), {
    params: Promise.resolve({ lang, kind, name }),
  });
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("METADATA_BASE_URL", "");
  vi.stubEnv("PUBLIC_ORIGIN", "");
  stored = new Map();
  pending = [];
  vi.stubGlobal("caches", {
    open: async () => ({
      match: async (key: Request) => stored.get(key.url)?.clone(),
      put: async (key: Request, response: Response) => void stored.set(key.url, response),
    }),
  });
  mocks.getCloudflareContext.mockReturnValue({
    ctx: { waitUntil: (task: Promise<unknown>) => pending.push(task) },
  });
  mocks.retrievePackage.mockResolvedValue(PACKAGE);
  mocks.renderSocialCard.mockResolvedValue({ bytes: PNG, complete: true });
});

afterEach(async () => {
  await Promise.all(pending);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("social card URLs", () => {
  const urlOf = (pkg: typeof PACKAGE, lang = "ja") => {
    const [image] = socialCardImages("store", pkg.name, packageCard(lang, pkg)) as {
      url: string;
    }[];
    return image.url;
  };

  // SNS は画像を URL ごとに覚えるので、変わらない URL では古いカードが出続ける。
  it.each([
    ["the name", { ...PACKAGE, displayName: "流線" }],
    ["the description", { ...PACKAGE, shortDescription: "流線を描く拡張機能" }],
    ["the icon", { ...PACKAGE, iconFileUrl: "/api/contents/icon-2" }],
    ["the screenshot", { ...PACKAGE, PackageScreenshot: [{ url: "/api/contents/other" }] }],
  ])("change with %s", (_what, changed) => {
    expect(urlOf(changed)).not.toBe(urlOf(PACKAGE));
    expect(urlOf({ ...PACKAGE })).toBe(urlOf(PACKAGE));
  });

  it("show at most five icons of a publisher", () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ iconFileUrl: `/api/contents/${i}` }));
    const card = publisherCard("ja", { displayName: "Alice", items: [{}, ...items] }, "9件");
    expect(card.icons).toEqual(items.slice(0, 5).map((item) => item.iconFileUrl));
  });
});

describe("social card route", () => {
  it("draws what the page shows, and draws it only once whatever the query says", async () => {
    const first = await get("ja/store/beutl.extensions.sample?v=1");
    expect(first.status).toBe(200);
    expect(first.headers.get("Content-Type")).toBe("image/png");
    expect(mocks.renderSocialCard).toHaveBeenCalledWith(
      packageCard("ja", PACKAGE),
      "https://beutl.example",
    );
    await Promise.all(pending);

    const second = await get("ja/store/beutl.extensions.sample?v=2&title=anything");
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(new Uint8Array(PNG));
    expect(mocks.renderSocialCard).toHaveBeenCalledTimes(1);
  });

  it("draws the publishers and the SDK packages too", async () => {
    mocks.retrievePublisher.mockResolvedValue({
      userName: "alice",
      displayName: "Alice",
      items: [{}],
    });
    mocks.getSdkPackage.mockResolvedValue({});
    expect((await get("ja/publishers/alice")).status).toBe(200);
    expect(mocks.renderSocialCard.mock.lastCall?.[0]).toMatchObject({
      title: "Alice",
      text: "公開パッケージ 1件",
    });
    expect((await get("en/packages/Beutl.Engine")).status).toBe(200);
    expect(mocks.renderSocialCard.mock.lastCall?.[0]).toMatchObject({
      label: "Beutl SDK",
      title: "Beutl.Engine",
    });
  });

  it("draws the version that the page of an SDK package was opened with", async () => {
    mocks.getSdkPackage.mockResolvedValue({});
    const card = sdkPackageCard("en", "Beutl.Engine", "Rendering engine");
    const [image] = socialCardImages("packages", "Beutl.Engine", card, "1.0.0-preview.1") as {
      url: string;
    }[];
    expect((await get(image.url.split("/api/og/")[1])).status).toBe(200);
    expect(mocks.getSdkPackage).toHaveBeenLastCalledWith("Beutl.Engine", "1.0.0-preview.1");

    expect((await get("en/packages/Beutl.Engine?version=not-a-version")).status).toBe(404);
    expect(mocks.getSdkPackage).toHaveBeenCalledTimes(1);
  });

  it.each(["xx/store/Example", "ja/toString/Example", "ja/packages/..%2F", "ja/store/missing"])(
    "answers 404 for %s",
    async (path) => {
      mocks.retrievePackage.mockResolvedValue(null);
      expect((await get(path)).status).toBe(404);
      expect(mocks.renderSocialCard).not.toHaveBeenCalled();
    },
  );

  it("keeps a card without one of its pictures only for a short time", async () => {
    mocks.renderSocialCard.mockResolvedValue({ bytes: PNG, complete: false });
    const response = await get("ja/store/Beutl.Extensions.Sample");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=300");
    await Promise.all(pending);
    const [copy] = stored.values();
    expect(copy.headers.get("Cache-Control")).toBe("public, max-age=300");
  });

  it("falls back to the default picture when it cannot draw", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.renderSocialCard.mockRejectedValue(new Error("Google Fonts is down"));
    const response = await get("ko/store/Beutl.Extensions.Sample");
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toContain("/img/og/ko.jpg?v=");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(stored.size).toBe(0);
  });

  it("draws the card when the cache cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const match = vi.fn().mockRejectedValue(new Error("cache is unavailable"));
    vi.stubGlobal("caches", { open: async () => ({ match, put: async () => {} }) });
    expect((await get("ja/store/Beutl.Extensions.Sample")).status).toBe(200);
    expect(match).toHaveBeenCalledTimes(1);
  });

  it("draws every time where there is no Worker cache", async () => {
    mocks.getCloudflareContext.mockImplementation(() => {
      throw new Error("no context");
    });
    expect((await get("ja/store/Beutl.Extensions.Sample")).status).toBe(200);
    expect(socialCardVersion(packageCard("ja", PACKAGE))).toMatch(/^[\da-f]{16}$/u);
  });
});

/** 幅と高さ。JPEG の SOF マーカーから読む。 */
function jpegSize(bytes: Buffer): [number, number] {
  let at = 2;
  while (bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xc3)
      return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error("Not a JPEG");
}

// scripts/og-images.mjs が画像と JSON を一緒に書き出す。片方だけをコミットすると、
// SNS は古い画像を出し続ける。
describe("default social cards", () => {
  it.each(availableLanguages)("has the picture its URL names in %s", (lang) => {
    const [image] = defaultOgImages(lang);
    const [path, version] = image.url.split("?v=");
    expect(path).toBe(`/img/og/${lang}.jpg`);
    const bytes = readFileSync(join(import.meta.dirname, "../../apps/web/public", path));
    expect(createHash("sha256").update(bytes).digest("hex").slice(0, 8)).toBe(version);
    expect(jpegSize(bytes)).toEqual([image.width, image.height]);
    // WhatsApp などは大きな画像を出さない。
    expect(bytes.byteLength).toBeLessThan(600_000);
  });
});
