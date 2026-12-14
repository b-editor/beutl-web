import type { Metadata } from "next";
import { Noto_Sans_JP } from "next/font/google";
import "../globals.css";
import { Toaster } from "@beutl/ui/ui/toaster";
import ProgressBarProvider from "@beutl/ui/progress-bar-provider";
import { notFound } from "next/navigation";
import { clientResources, getTranslation, defaultLanguage, isAvailableLanguage } from "@beutl/i18n";
import { I18nResources } from "@beutl/ui/i18n-client";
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
  // Canonical/hreflang は子の generateMetadata が alternates を持たない限り
  // ここから継承される。パスは rewrite 前の x-pathname から取り、クエリは
  // 落ちるため検索結果URLが正規URLへ寄せられる。
  const seo = seoAlternatesFor(lang, await currentSeoPathname());
  return {
    metadataBase: process.env.METADATA_BASE_URL
      ? new URL(process.env.METADATA_BASE_URL)
      : undefined,
    title: "Beutl",
    description: t("main:description"),
    applicationName: "Beutl",
    alternates: seo?.alternates,
    openGraph: {
      ...(seo ? { url: absoluteCanonical(seo.canonical) } : {}),
      title: "Beutl",
      description: t("main:description"),
      images: [
        {
          // OGP 画像は日本語版と英語版だけを用意している。
          url: `/img/ogp-${lang === "ja" ? "ja" : "en"}.png`,
          width: 2400,
          height: 1260,
        },
      ],
    },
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
