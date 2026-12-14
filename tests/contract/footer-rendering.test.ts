import { createRequire } from "node:module";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";

// The language links read the path the browser shows, because the footer sits in
// a layout that client-side navigation keeps mounted.
const state = vi.hoisted(() => ({ pathname: null as string | null, search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock("@beutl/i18n", async () => ({
  ...(await import("@beutl/i18n/settings")),
  getTranslation: async () => ({ t: (key: string) => key }),
}));

let Footer: typeof import("../../apps/web/src/components/footer").default;
const fromWeb = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { renderToStaticMarkup } = fromWeb("react-dom/server");

beforeAll(async () => {
  ({ default: Footer } = await import("../../apps/web/src/components/footer"));
});

describe("footer language links", () => {
  it("links each language's homepage when the path is unknown", async () => {
    state.pathname = null;
    state.search = "";
    const html = renderToStaticMarkup(await Footer({ lang: "ja" }));
    expect(html).toContain('href="/ja"');
    expect(html).toContain('href="/en"');
  });

  it.each(["ja", "en"])("preserves the page path when switching from %s", async (lang) => {
    state.pathname = `/${lang}/store/ja-plugin/en-plugin`;
    state.search = "";
    const html = renderToStaticMarkup(await Footer({ lang }));
    expect(html).toContain('href="/ja/store/ja-plugin/en-plugin"');
    expect(html).toContain('href="/en/store/ja-plugin/en-plugin"');
  });

  it("links every supported language from a regional prefix such as pt-BR", async () => {
    state.pathname = "/pt-BR/store";
    state.search = "";
    const html = renderToStaticMarkup(await Footer({ lang: "pt-BR" }));
    for (const lang of [
      "ja",
      "en",
      "zh-CN",
      "ko",
      "es",
      "de",
      "fr",
      "it",
      "pl",
      "pt-BR",
      "ru",
      "tr",
      "vi",
    ]) {
      expect(html).toContain(`href="/${lang}/store"`);
    }
    expect(html).toContain("Português (Brasil)");
  });

  it("keeps the query, such as a sign-in return path", async () => {
    state.pathname = "/de/account/sign-in";
    state.search = "returnUrl=%2Fde%2Fdashboard";
    const html = renderToStaticMarkup(await Footer({ lang: "de" }));
    expect(html).toContain('href="/fr/account/sign-in?returnUrl=%2Fde%2Fdashboard"');
  });
});
