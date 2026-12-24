import "server-only";
import type { Metadata } from "next";
import { headers } from "next/headers";
import {
  availableLanguages,
  defaultLanguage,
  fallbackLanguage,
  isAvailableLanguage,
} from "@beutl/i18n";
import { defaultOgImages } from "./default-og-image";
import { absoluteUrl } from "./site-origin";

type SeoAlternates = NonNullable<Metadata["alternates"]>;

/** 本文が日本語と英語しか無い法務ページの言語。 */
export const LEGAL_PAGE_LANGUAGES = ["ja", "en"] as const;

/** ストアの SDK 一覧。 */
export const SDK_LISTING_PATH = "/store?type=development";

// `og:locale` は言語タグではなく `ll_CC` 形式を要求する。
const OG_LOCALES: Record<string, string> = {
  ja: "ja_JP",
  en: "en_US",
  "zh-CN": "zh_CN",
  ko: "ko_KR",
  es: "es_ES",
  de: "de_DE",
  fr: "fr_FR",
  it: "it_IT",
  pl: "pl_PL",
  "pt-BR": "pt_BR",
  ru: "ru_RU",
  tr: "tr_TR",
  vi: "vi_VN",
};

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

/** `path` は言語の接頭辞を含まない。 */
export function localizedPath(lang: string, path: string): string {
  return path === "/" ? `/${lang}` : `/${lang}${path}`;
}

/** 本文の無い言語の代わりに見せる言語版。 */
function substituteLanguage(languages: readonly string[]): string {
  return (
    [fallbackLanguage, defaultLanguage].find((code) => languages.includes(code)) ?? languages[0]
  );
}

/**
 * hreflang ごとのパス。ページとサイトマップの両方がこれを使う。
 *
 * x-default は対応していない言語の閲覧者に案内するページなので、既定言語の日本語では
 * なく英語にする。
 */
export function hreflangPaths(
  path: string,
  languages: readonly string[] = availableLanguages,
): Record<string, string> {
  return {
    ...Object.fromEntries(languages.map((code) => [code, localizedPath(code, path)])),
    "x-default": localizedPath(substituteLanguage(languages), path),
  };
}

/**
 * Canonical + hreflang alternates for `lang` on the given pathname, with or
 * without a language prefix. `languages` defaults to every UI language; pages
 * translated into only some languages (the legal docs exist in ja/en) should
 * pass that subset.
 */
export function seoAlternatesFor(
  lang: string,
  pathname: string,
  languages: readonly string[] = availableLanguages,
): { canonical: string; alternates: SeoAlternates } | undefined {
  if (!isAvailableLanguage(lang)) return undefined;
  const path = stripLangPrefix(pathname);
  if (isNonPublicPath(path)) return undefined;

  // `lang` が対象言語の部分集合に無い場合 (ja/enしか本文が無い法務ページを
  // /fr/... で開いたケース) は、そのURL自体を canonical にせず、実際に
  // 本文を持つ言語版へ寄せる。hreflang の集合に無い canonical を指すと
  // 検索エンジン側で無効化されるため。
  const canonical = localizedPath(
    languages.includes(lang) ? lang : substituteLanguage(languages),
    path,
  );
  return {
    canonical,
    alternates: { canonical, languages: hreflangPaths(path, languages) },
  };
}

type OpenGraphImages = NonNullable<Metadata["openGraph"]>["images"];

/**
 * 公開ページのメタデータ一式。
 *
 * 子の openGraph は親を丸ごと置き換えるため、タイトルだけを書いたページからは
 * og:url や og:site_name が消える。ページごとに書かず、必ずここで揃える。
 *
 * `path` には登録されている綴りを渡す。パッケージ名や公開者名は大文字と小文字を
 * 区別せずに引けるので、リクエストの URL から作ると綴り違いの URL がそれぞれ
 * 自分を正規の URL だと名乗ってしまう。
 */
export function publicPageMetadata({
  lang,
  path,
  title,
  socialTitle = title,
  description,
  images,
  languages = availableLanguages,
}: {
  lang: string;
  path: string;
  title: string;
  /** SNS のカードに出すタイトル。サイト名は別に表示されるので省ける。 */
  socialTitle?: string;
  description: string;
  images?: OpenGraphImages;
  languages?: readonly string[];
}): Metadata {
  const seo = seoAlternatesFor(lang, path, languages);
  const contentLanguage = languages.includes(lang) ? lang : substituteLanguage(languages);
  return {
    title,
    description,
    alternates: seo?.alternates,
    // twitter は定義しない。未定義なら openGraph から title / description / image が
    // 補われ、summary_large_image のカードになる。
    openGraph: {
      ...(seo ? { url: absoluteUrl(seo.canonical) } : {}),
      type: "website",
      siteName: "Beutl",
      locale: OG_LOCALES[contentLanguage],
      title: socialTitle,
      description,
      images: images ?? defaultOgImages(contentLanguage),
    },
  };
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
