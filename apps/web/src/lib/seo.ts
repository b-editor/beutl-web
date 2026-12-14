import "server-only";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { availableLanguages, defaultLanguage, isAvailableLanguage } from "@beutl/i18n";

/**
 * Public origin for absolute SEO URLs. Same precedence as the OGP metadata
 * base: explicit override, then the production worker var, then production.
 */
export function seoOrigin(): string {
  const raw =
    process.env.METADATA_BASE_URL || process.env.PUBLIC_ORIGIN || "https://beutl.beditor.net";
  return raw.replace(/\/$/u, "");
}

type SeoAlternates = NonNullable<Metadata["alternates"]>;

function stripLangPrefix(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length > 0 && isAvailableLanguage(segments[0])) {
    segments.shift();
  }
  return segments.length > 0 ? `/${segments.join("/")}` : "/";
}

/**
 * Paths that must never be advertised as canonical (or hreflang-linked):
 * authenticated areas, account flows, checkout, and secret preview rooms.
 */
function isNonPublicPath(pathWithoutLang: string): boolean {
  const segments = pathWithoutLang.split("/").filter(Boolean);
  return (
    segments[0] === "dashboard" ||
    segments[0] === "account" ||
    segments[0] === "preview" ||
    segments.includes("checkout")
  );
}

/**
 * Canonical + hreflang alternates for `lang` on the given request pathname
 * (the unrewritten one from the `x-pathname` header). `languages` defaults
 * to every UI language; pages translated into only some languages (the
 * legal docs exist in ja/en) should pass that subset.
 */
export function seoAlternatesFor(
  lang: string,
  pathname: string,
  languages: readonly string[] = availableLanguages,
): { canonical: string; alternates: SeoAlternates } | undefined {
  if (!isAvailableLanguage(lang)) return undefined;
  const path = stripLangPrefix(pathname);
  if (isNonPublicPath(path)) return undefined;

  const localized = (code: string) => (path === "/" ? `/${code}` : `/${code}${path}`);
  // `lang` が対象言語の部分集合に無い場合 (ja/enしか本文が無い法務ページを
  // /fr/... で開いたケース) は、そのURL自体を canonical にせず、実際に
  // 本文を持つ言語版へ寄せる。hreflang の集合に無い canonical を指すと
  // 検索エンジン側で無効化されるため。
  const canonicalLang = languages.includes(lang)
    ? lang
    : languages.includes("en")
      ? "en"
      : languages.includes(defaultLanguage)
        ? defaultLanguage
        : languages[0];
  const canonical = localized(canonicalLang);
  const languageMap: Record<string, string> = Object.fromEntries(
    languages.map((code) => [code, localized(code)]),
  );
  languageMap["x-default"] = localized(defaultLanguage);

  return {
    canonical,
    alternates: { canonical, languages: languageMap },
  };
}

/** Absolute canonical URL for use as `openGraph.url`. */
export function absoluteCanonical(canonicalPath: string): string {
  return `${seoOrigin()}${canonicalPath}`;
}

/**
 * The request pathname before locale rewriting. Falls back to "/" outside a
 * request context (e.g. metadata generation in tests or error rendering).
 */
export async function currentSeoPathname(): Promise<string> {
  try {
    return (await headers()).get("x-pathname") ?? "/";
  } catch {
    // リクエストコンテキスト外 ([lang] を解決できない404フォールバック等) では
    // headers() がエラーを投げる。その場合も言語パラメータから canonical を
    // 組み立てられるため、パスは "/" へ落としてよい (メタデータ生成だけの話で、
    // 画面の描画には影響しない)。
    return "/";
  }
}
