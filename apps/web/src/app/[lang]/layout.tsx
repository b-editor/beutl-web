import type { Metadata } from "next";
import { Noto_Sans_JP } from "next/font/google";
import "../globals.css";
import { Toaster } from "@beutl/ui/ui/toaster";
import ProgressBarProvider from "@beutl/ui/progress-bar-provider";
import { notFound } from "next/navigation";
import { clientResources, getTranslation, defaultLanguage, isAvailableLanguage } from "@beutl/i18n";
import { I18nResources } from "@beutl/ui/i18n-client";
import { getSiteOrigin } from "@/lib/site-origin";
import { currentSeoPathname, publicPageMetadata } from "@/lib/seo";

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
  return {
    // 自前の generateMetadata を持たないページの既定。パスは rewrite 前の
    // x-pathname から取る。
    ...publicPageMetadata({
      lang,
      path: await currentSeoPathname(),
      title: "Beutl",
      description: t("main:description"),
    }),
    // 本番では localhost に解決されてしまうため、常に公開オリジンへ寄せる。
    metadataBase: new URL(getSiteOrigin()),
    applicationName: "Beutl",
    // 検索結果にスクリーンショットなどの画像を大きく出すことを許可する。noindex の
    // ページは自分の robots で丸ごと上書きする。
    robots: { "max-image-preview": "large" },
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
