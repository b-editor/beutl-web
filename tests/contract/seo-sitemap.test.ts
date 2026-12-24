import { describe, expect, it } from "vite-plus/test";
import { setDbProvider } from "@beutl/db";
import sitemap, { dynamic } from "@/app/sitemap";

const updatedAt = new Date("2026-01-02T03:04:05.000Z");
const publishedAt = new Date("2026-02-03T04:05:06.000Z");

function stubDb() {
  setDbProvider(
    async () =>
      ({
        package: {
          findMany: async (args: { where: { audience?: string } }) =>
            args.where.audience === "DEVELOPMENT"
              ? [{ name: "Beutl.Dev.Sample", updatedAt }]
              : [
                  {
                    name: "Beutl.Captions.Basic",
                    updatedAt,
                    user: { Profile: { userName: "alice" } },
                  },
                ],
        },
        publishedPackageVersion: {
          groupBy: async () => [
            { name: "beutl.dev.sample", _max: { createdAt: publishedAt } },
            { name: "beutl.captions.basic", _max: { createdAt: new Date("2025-12-01") } },
          ],
        },
      }) as never,
  );
}

describe("sitemap", () => {
  it("lists static pages, packages, publishers, and development packages per language", async () => {
    stubDb();
    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);

    expect(urls).toContain("https://beutl.beditor.net/ja");
    expect(urls).toContain("https://beutl.beditor.net/en/store");
    expect(urls).toContain("https://beutl.beditor.net/ko/store/Beutl.Captions.Basic");
    expect(urls).toContain("https://beutl.beditor.net/fr/publishers/alice");
    expect(urls).toContain("https://beutl.beditor.net/de/packages/Beutl.Dev.Sample");

    // Legal docs exist only in ja/en, so no other localized URLs are advertised.
    expect(urls).toContain("https://beutl.beditor.net/ja/docs/privacy");
    expect(urls).toContain("https://beutl.beditor.net/en/docs/privacy");
    expect(urls.some((u) => u.includes("/fr/docs/privacy"))).toBe(false);

    const pkg = entries.find((e) => e.url.endsWith("/en/store/Beutl.Captions.Basic"));
    expect(pkg?.lastModified).toBe(updatedAt);
    // Publishing a release can leave Package.updatedAt alone, so the later of the two counts.
    expect(entries.find((e) => e.url.endsWith("/en/packages/Beutl.Dev.Sample"))?.lastModified).toBe(
      publishedAt,
    );
    // Readers of an unsupported language get English, not the default language.
    expect(pkg?.alternates?.languages?.["x-default"]).toBe(
      "https://beutl.beditor.net/en/store/Beutl.Captions.Basic",
    );
    expect(Object.keys(pkg?.alternates?.languages ?? {})).toContain("zh-CN");

    const doc = entries.find((e) => e.url.endsWith("/en/docs/terms"));
    expect(Object.keys(doc?.alternates?.languages ?? {}).sort()).toEqual(["en", "ja", "x-default"]);
  });

  it("is generated per request, so a newly published package is listed without a deploy", () => {
    // A static metadata route keeps its first response in KV until the next build.
    expect(dynamic).toBe("force-dynamic");
  });

  it("still serves static entries when the database is unavailable", async () => {
    setDbProvider(async () => {
      throw new Error("db unavailable");
    });
    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain("https://beutl.beditor.net/ja/store");
    expect(urls.some((u) => u.includes("/store/Beutl.Captions.Basic"))).toBe(false);
  });
});
