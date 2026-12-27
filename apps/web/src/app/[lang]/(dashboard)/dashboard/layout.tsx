import type { Metadata } from "next";
import { authOrSignIn } from "@/lib/auth-guard";
import { DashboardSidebar, DeveloperConsoleLabel } from "@/components/dashboard/dashboard-sidebar";
import { clientResources, getTranslation } from "@beutl/i18n";
import { I18nResources } from "@beutl/ui/i18n-client";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@beutl/ui/ui/sidebar";

const DASHBOARD_CLIENT_NAMESPACES = [
  "account",
  "dashboard",
  "developer",
  "preview",
  "storage",
  "store",
];
import { cookies } from "next/headers";

// ダッシュボード配下は全ページ認証必須で公開コンテンツではないため、
// 検索エンジンに載せない (未認証時はサインインへリダイレクトされる)。
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// ダッシュボードはサイト共通の NavBar を出さず、サイドバーだけをシェルにする。
export default async function Layout(props: LayoutProps<"/[lang]/dashboard">) {
  const { lang } = await props.params;
  // ダッシュボード配下は全ページ認証必須。getSession は React cache 済みなので、
  // 配下の page が改めて authOrSignIn() を呼んでもセッション取得は 1 回で済む。
  const session = await authOrSignIn();
  const { t } = await getTranslation(lang);

  // SidebarProvider はクライアント側で sidebar_state クッキーを書くだけで読まない。
  // 初回描画から開閉状態を復元するためサーバー側で読む。
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";

  return (
    <I18nResources resources={clientResources(lang, DASHBOARD_CLIENT_NAMESPACES)}>
      <SidebarProvider defaultOpen={defaultOpen}>
        <DashboardSidebar
          lang={lang}
          user={{
            name: session.user?.name,
            email: session.user?.email,
            image: session.user?.image,
          }}
        />
        <SidebarInset>
          <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
            <SidebarTrigger aria-label={t("dashboard:toggleSidebar")} />
            <DeveloperConsoleLabel lang={lang} />
          </header>
          <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6 md:py-8">{props.children}</div>
        </SidebarInset>
      </SidebarProvider>
    </I18nResources>
  );
}
