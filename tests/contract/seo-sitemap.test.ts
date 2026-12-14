import { describe, expect, it } from "vite-plus/test";
import { setDbProvider } from "@beutl/db";
import sitemap from "@/app/sitemap";

const updatedAt = new Date("2026-01-02T03:04:05.000Z");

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
    expect(pkg?.alternates?.languages?.["x-default"]).toBe(
      "https://beutl.beditor.net/ja/store/Beutl.Captions.Basic",
    );
    expect(Object.keys(pkg?.alternates?.languages ?? {})).toContain("zh-CN");

    const doc = entries.find((e) => e.url.endsWith("/en/docs/terms"));
    expect(Object.keys(doc?.alternates?.languages ?? {}).sort()).toEqual(["en", "ja", "x-default"]);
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
