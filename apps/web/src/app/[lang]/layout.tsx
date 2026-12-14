import type { Metadata } from "next";
import { Noto_Sans_JP } from "next/font/google";
import "../globals.css";
import { Toaster } from "@beutl/ui/ui/toaster";
import ProgressBarProvider from "@beutl/ui/progress-bar-provider";
import { notFound } from "next/navigation";
import { clientResources, getTranslation, defaultLanguage, isAvailableLanguage } from "@beutl/i18n";
import { I18nResources } from "@beutl/ui/i18n-client";
import { getSiteOrigin } from "@/lib/site-origin";
import { availableLanguages } from "@beutl/i18n";

// `og:locale` は言語タグではなく `ll_CC` 形式を要求する。未対応言語は
// 基底言語へ落とす (例: pt-BR はそのまま pt_BR として成立する)。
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

function ogLocale(lang: string): string {
  if (OG_LOCALES[lang]) return OG_LOCALES[lang];
  const [base = "en", region] = lang.split("-");
  return `${base}_${(region ?? base).toUpperCase()}`;
}
import { absoluteCanonical, currentSeoPathname, seoAlternatesFor } from "@/lib/seo";

// 管理画面の文言 (admin) はこのアプリでは読まない。
const CLIENT_NAMESPACES = [
  "account",
  "api-errors",
  "auth",
  "dashboard",
  "developer",
  "feedback",
  "main",
  "preview",
  "storage",
  "store",
  "translation",
];

const notoSansJP = Noto_Sans_JP({
  subsets: ["latin"],
  variable: "--font-noto-sans-jp",
});

type Props = LayoutProps<"/[lang]">;

export async function generateMetadata(props: Props): Promise<Metadata> {
  const params = await props.params;
  // 404 は middleware により /[lang] 配下へリライトされるが、
  // ルート直下の /_not-found では lang パラメータが解決されないため
  // デフォルト言語にフォールバックする。
  const lang = params.lang ?? defaultLanguage;
  const { t } = await getTranslation(lang);
  const description = t("main:description");
  // OGP 画像は日本語版と英語版だけを用意している。
  const ogImage = {
    url: `/img/ogp-${lang === "ja" ? "ja" : "en"}.png`,
    width: 2400,
    height: 1260,
    alt: "Beutl",
  };
  // Canonical/hreflang は子の generateMetadata が alternates を持たない限り
  // ここから継承される。パスは rewrite 前の x-pathname から取り、クエリは
  // 落ちるため検索結果URLが正規URLへ寄せられる。
  const seo = seoAlternatesFor(lang, await currentSeoPathname());
  return {
    // 本番では localhost に解決されてしまうため、常に公開オリジンへ寄せる。
    metadataBase: new URL(getSiteOrigin()),
    title: "Beutl",
    description,
    applicationName: "Beutl",
    alternates: seo?.alternates,
    openGraph: {
      ...(seo ? { url: absoluteCanonical(seo.canonical) } : {}),
      type: "website",
      siteName: "Beutl",
      locale: ogLocale(lang),
      alternateLocale: availableLanguages.filter((code) => code !== lang).map(ogLocale),
      title: "Beutl",
      description,
      images: [ogImage],
    },
    // twitter はここでは定義しない。定義すると子の openGraph だけを持つ
    // ページ (publisher等) でも固定の "Beutl" が twitter:title に残ってしまう。
    // 未定義なら Next/vinext が openGraph から title/description/image を
    // 自動補完する (PR前から本番で summary_large_image が出ていた方式)。
  };
}

export default async function LangLayout(props: Props) {
  const params = await props.params;
  // 404 は middleware により /[lang] 配下へリライトされるが、
  // ルート直下の /_not-found では lang パラメータが解決されないため
  // デフォルト言語にフォールバックする。
  const lang = params.lang ?? defaultLanguage;
  // middleware がロケールを付けずに通すパス (/favicon.ico, /robots.txt, /img,
  // /api) は、実体が無いと [lang] に一致してこのツリーへ落ちる。そのまま描画
  // すると存在しないパスがトップページとして 200 で返るため、404 を返す。
  if (!isAvailableLanguage(lang)) {
    notFound();
  }
  const { children } = props;

  return (
    <html lang={lang} className="dark" data-scroll-behavior="smooth">
      <body className={`${notoSansJP.variable} antialiased`}>
        <I18nResources resources={clientResources(lang, CLIENT_NAMESPACES)}>
          <ProgressBarProvider>
            {children}
            <Toaster />
          </ProgressBarProvider>
        </I18nResources>
      </body>
    </html>
  );
}
