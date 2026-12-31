import type { Metadata } from "next";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { availableLanguages } from "@beutl/i18n";
import { renderToStaticMarkup } from "../../apps/web/node_modules/react-dom/server";

const mocks = vi.hoisted(() => ({
  retrievePackage: vi.fn(),
  retrievePublisher: vi.fn(),
  findNugetPackageVersions: vi.fn(),
  tryReleaseMetadata: vi.fn(),
}));
vi.mock("@/lib/better-auth", () => ({ auth: { api: { getSession: async () => null } } }));
vi.mock("@/lib/currency", () => ({ guessCurrency: async () => "USD" }));
vi.mock("@/lib/store-utils", () => ({
  retrievePackage: mocks.retrievePackage,
  retrievePackages: async () => [],
  retrievePrices: async () => [],
}));
vi.mock("../../apps/web/src/app/[lang]/(store)/store/[name]/components", () => ({
  ClientPage: () => null,
}));
vi.mock("../../apps/web/src/app/[lang]/(store)/publishers/[name]/actions", () => ({
  retrievePublisher: mocks.retrievePublisher,
}));
vi.mock("@beutl/api/nuget/catalog", () => ({
  findNugetPackage: async () => ({ Release: [{ version: "1.0.0" }] }),
  findNugetPackageVersions: mocks.findNugetPackageVersions,
  findNugetVersion: () => undefined,
  searchNugetPackages: async () => ({ packages: [], totalHits: 0 }),
  catalogMetadata: async () => null,
  sortNugetReleases: (releases: unknown[]) => releases,
  tryReleaseMetadata: mocks.tryReleaseMetadata,
}));

import { publicPageMetadata } from "@/lib/seo";
import { generateMetadata as termsMetadata } from "../../apps/web/src/app/[lang]/(docs)/docs/terms/page";
import { generateMetadata as sdkMetadata } from "../../apps/web/src/app/[lang]/(main)/packages/[name]/page";
import PublisherPage, {
  generateMetadata as publisherMetadata,
} from "../../apps/web/src/app/[lang]/(store)/publishers/[name]/page";
import { generateMetadata as packageMetadata } from "../../apps/web/src/app/[lang]/(store)/store/[name]/page";
import { generateMetadata as storeMetadata } from "../../apps/web/src/app/[lang]/(store)/store/page";

const ORIGIN = "https://beutl.beditor.net";
const canonicalOf = (metadata: Metadata) => metadata.alternates?.canonical;
const propsOf = (params: Record<string, string>, searchParams: Record<string, string> = {}) =>
  ({
    params: Promise.resolve(params),
    searchParams: Promise.resolve(searchParams),
  }) as never;

beforeEach(() => {
  // 絶対 URL は環境変数から決まるので、開発者のローカル設定に左右されないようにする。
  vi.stubEnv("METADATA_BASE_URL", "");
  vi.stubEnv("PUBLIC_ORIGIN", "");
});

describe("public page metadata", () => {
  it("links every language version to itself and to all the others", () => {
    const pages = availableLanguages.map((lang) =>
      publicPageMetadata({ lang, path: "/store", title: "Store", description: "" }),
    );
    for (const [index, lang] of availableLanguages.entries()) {
      expect(canonicalOf(pages[index])).toBe(`/${lang}/store`);
      // hreflang は互いに指し合っていないと無視される。
      expect(pages[index].alternates?.languages).toEqual({
        ...Object.fromEntries(availableLanguages.map((code) => [code, `/${code}/store`])),
        "x-default": "/en/store",
      });
    }
  });

  it("repeats what the parent's Open Graph block would have supplied", () => {
    const metadata = publicPageMetadata({
      lang: "pt-BR",
      path: "/",
      title: "Title | Beutl",
      socialTitle: "Title",
      description: "Description",
    });
    expect(metadata.title).toBe("Title | Beutl");
    expect(metadata.openGraph).toEqual({
      url: `${ORIGIN}/pt-BR`,
      type: "website",
      siteName: "Beutl",
      locale: "pt_BR",
      title: "Title",
      description: "Description",
      images: [
        {
          url: expect.stringMatching(/^\/img\/og\/pt-BR\.jpg\?v=/u),
          width: 2400,
          height: 1260,
          alt: "Beutl",
        },
      ],
    });
  });

  it("points a page without its own text at the language that has it", async () => {
    const metadata = await termsMetadata(propsOf({ lang: "fr" }));
    expect(canonicalOf(metadata)).toBe("/en/docs/terms");
    expect(metadata.openGraph).toMatchObject({
      url: `${ORIGIN}/en/docs/terms`,
      locale: "en_US",
    });
    expect(metadata.alternates?.languages).toEqual({
      ja: "/ja/docs/terms",
      en: "/en/docs/terms",
      "x-default": "/en/docs/terms",
    });
  });

  it.each(["/dashboard/storage", "/account/sign-in", "/store/Example/checkout", "/preview/a/b"])(
    "never advertises %s",
    (path) => {
      const metadata = publicPageMetadata({ lang: "en", path, title: "", description: "" });
      expect(metadata.alternates).toBeUndefined();
      expect(metadata.openGraph).not.toHaveProperty("url");
    },
  );
});

describe("store listing metadata", () => {
  it.each([
    [{}, "/ja/store"],
    [{ type: "extension", query: "字幕" }, "/ja/store"],
    // SDK の一覧はほかの絞り込みと違い、/store に出ないパッケージを並べる。
    [{ type: "development", page: "2" }, "/ja/store?type=development"],
  ])("resolves %j to %s", async (searchParams, canonical) => {
    const metadata = await storeMetadata(propsOf({ lang: "ja" }, searchParams));
    expect(canonicalOf(metadata)).toBe(canonical);
  });
});

describe("package page metadata", () => {
  it("uses the registered spelling, whatever case the URL was opened with", async () => {
    mocks.retrievePackage.mockResolvedValue({
      name: "Beutl.Extensions.Sample",
      displayName: "集中線",
      shortDescription: "集中線を描く拡張機能",
      PackageScreenshot: [{ url: "/api/contents/screenshot" }],
      iconFileUrl: "/api/contents/icon",
    });
    const metadata = await packageMetadata(
      propsOf({ lang: "ja", name: "BEUTL.extensions.sample" }),
    );
    expect(canonicalOf(metadata)).toBe("/ja/store/Beutl.Extensions.Sample");
    expect(metadata.title).toBe("集中線 | Beutl");
    expect(metadata.openGraph).toMatchObject({
      siteName: "Beutl",
      title: "集中線",
      url: `${ORIGIN}/ja/store/Beutl.Extensions.Sample`,
      images: [
        {
          url: expect.stringMatching(
            /^https:\/\/beutl\.beditor\.net\/api\/og\/ja\/store\/Beutl\.Extensions\.Sample\?v=\w+$/u,
          ),
          width: 1200,
          height: 630,
          alt: "集中線",
        },
      ],
    });
  });
});

describe("SDK package page metadata", () => {
  const load = async (description: string) => {
    mocks.findNugetPackageVersions.mockResolvedValue({
      name: "Beutl.Engine",
      Release: [{ version: "1.0.0", nugetListed: true }],
    });
    mocks.tryReleaseMetadata.mockResolvedValue({ metadata: { title: "", description } });
    return await sdkMetadata(propsOf({ lang: "en", name: "beutl.engine" }));
  };

  it("keeps the description the author wrote", async () => {
    const metadata = await load("Rendering engine of Beutl.");
    expect(metadata.description).toBe("Rendering engine of Beutl.");
    expect(canonicalOf(metadata)).toBe("/en/packages/Beutl.Engine");
  });

  it("does not publish the text dotnet pack fills in for a missing description", async () => {
    const metadata = await load("Package Description");
    expect(metadata.description).toContain("Beutl.Engine");
    expect(metadata.description).not.toContain("Package Description");
  });
});

describe("publisher page", () => {
  const publisher = {
    userName: "Alice",
    displayName: "Alice & Bob",
    items: [
      { id: "1", name: "Example.Package", shortDescription: "", userName: "Alice", tags: [] },
    ],
  };

  it("answers 404 when nobody has published under the name", async () => {
    mocks.retrievePublisher.mockResolvedValue(null);
    const props = propsOf({ lang: "ja", name: "nobody" });
    expect(await publisherMetadata(props)).toEqual({});
    await expect(PublisherPage(props)).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
  });

  it("uses the registered spelling and escapes the name once", async () => {
    mocks.retrievePublisher.mockResolvedValue(publisher);
    const props = propsOf({ lang: "en", name: "ALICE" });
    const metadata = await publisherMetadata(props);
    expect(canonicalOf(metadata)).toBe("/en/publishers/Alice");
    expect(metadata.title).toBe("Packages created by Alice & Bob | Beutl");

    const html = renderToStaticMarkup(await PublisherPage(props));
    expect(html).toContain("<h1");
    expect(html).toContain("Packages created by Alice &amp; Bob</h1>");
    // 接頭辞の無いリンクは、言語を持たない URL (日本語版) へ評価を渡してしまう。
    expect(html).toContain('href="/en/store/Example.Package"');
    expect(html).not.toContain('href="/store/');
  });
});
