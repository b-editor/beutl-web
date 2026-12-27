"use client";

import { useTranslation } from "@beutl/ui/i18n-client";
import { Avatar, AvatarFallback, AvatarImage } from "@beutl/ui/ui/avatar";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@beutl/ui/ui/sidebar";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CircleUser,
  Code2,
  CreditCard,
  GitBranch,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  Library,
  LogOut,
  Mail,
  Package,
  Shield,
  Store,
  Trash,
  type LucideIcon,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { navHref } from "@/components/site-links";

type SidebarUser = {
  name?: string | null;
  email?: string | null;
  image?: string | null;
};

function useDashboardLocation() {
  const pathname = usePathname();
  // middleware は既定ロケールを redirect ではなく rewrite するため、pathname には
  // ロケール接頭辞が付く場合 (/en/dashboard/storage) と付かない場合
  // (/dashboard/storage) がある。どちらでも動くよう固定インデックスではなく
  // "dashboard" の位置を基準に section を取る。(admin-nav.tsx と同じ手法)
  const segments = pathname?.split("/").filter(Boolean) ?? [];
  const dashboardIndex = segments.indexOf("dashboard");
  const section = (dashboardIndex === -1 ? undefined : segments[dashboardIndex + 1]) ?? "overview";
  const subSlug = dashboardIndex === -1 ? undefined : segments[dashboardIndex + 2];
  return { pathname, section, subSlug, inDeveloperConsole: section === "developer" };
}

function NavItem<T extends string>({
  href,
  label,
  icon: Icon,
  isActive,
}: {
  href: Route<T>;
  label: string;
  icon: LucideIcon;
  isActive?: boolean;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isActive}
        tooltip={label}
        render={<Link href={href} prefetch={false} />}
      >
        <Icon />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * ダッシュボードのサイドバー。開発者向けの画面 (/dashboard/developer) は普段の画面と
 * 項目を混ぜず、サイドバーごと開発者コンソールに切り替える。
 */
export function DashboardSidebar({ lang, user }: { lang: string; user: SidebarUser }) {
  const { t } = useTranslation(lang);
  const { setOpenMobile } = useSidebar();
  const { pathname, section, subSlug, inDeveloperConsole } = useDashboardLocation();

  // モバイルではサイドバーが Sheet になる。ダッシュボードの layout は子ルート間の
  // 遷移でマウントされたままなので、閉じないとシートとオーバーレイが遷移先に
  // 残り続ける。
  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);

  return (
    <Sidebar collapsible="icon">
      {inDeveloperConsole ? (
        <DeveloperMenu lang={lang} subSlug={subSlug} />
      ) : (
        <UserMenu lang={lang} user={user} section={section} subSlug={subSlug} />
      )}

      <SidebarFooter>
        {!inDeveloperConsole && (
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                variant="outline"
                tooltip={t("dashboard:nav.developer")}
                render={<Link href={`/${lang}/dashboard/developer`} prefetch={false} />}
              >
                <Code2 />
                <span className="truncate">{t("dashboard:nav.developer")}</span>
                <ArrowRight className="ml-auto" aria-hidden />
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
        <SidebarMenu>
          {/* ダッシュボードは共通の NavBar を出さないので、公開サイトへの出口を
              ここに置く。 */}
          <NavItem href={navHref("docs", lang)} label={t("docs")} icon={BookOpen} />
          <NavItem href={navHref("store", lang)} label={t("store")} icon={Store} />
          <NavItem href={`/${lang}/account/sign-out`} label={t("signOut")} icon={LogOut} />
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

function UserMenu({
  lang,
  user,
  section,
  subSlug,
}: {
  lang: string;
  user: SidebarUser;
  section: string;
  subSlug?: string;
}) {
  const { t } = useTranslation(lang);
  const displayName = user.name || user.email || "";
  const isAccountPage = (slug: string) => section === "account" && subSlug === slug;

  return (
    <>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            {/* 選択状態は下のメニューが持つので、ここは素性の表示に徹する。 */}
            <SidebarMenuButton
              size="lg"
              tooltip={displayName}
              render={<Link href={`/${lang}/dashboard/account/email`} prefetch={false} />}
            >
              <Avatar className="h-8 w-8 shrink-0 rounded-lg">
                {user.image && <AvatarImage src={user.image} alt={displayName} />}
                <AvatarFallback className="rounded-lg">
                  <CircleUser className="h-4 w-4" />
                </AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">{displayName}</span>
                {user.email && (
                  <span className="truncate text-xs text-muted-foreground">{user.email}</span>
                )}
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <NavItem
                href={`/${lang}/dashboard`}
                label={t("dashboard:nav.overview")}
                icon={LayoutDashboard}
                isActive={section === "overview"}
              />
              <NavItem
                href={`/${lang}/dashboard/storage`}
                label={t("dashboard:nav.storage")}
                icon={HardDrive}
                isActive={section === "storage"}
              />
              <NavItem
                href={`/${lang}/dashboard/repositories`}
                label={t("dashboard:nav.repositories")}
                icon={GitBranch}
                isActive={section === "repositories"}
              />
              <NavItem
                href={`/${lang}/dashboard/library`}
                label={t("dashboard:nav.library")}
                icon={Library}
                isActive={section === "library"}
              />
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>{t("dashboard:nav.account")}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <NavItem
                href={`/${lang}/dashboard/account/email`}
                label={t("account:email.title")}
                icon={Mail}
                isActive={isAccountPage("email")}
              />
              <NavItem
                href={`/${lang}/dashboard/account/billing`}
                label={t("account:billing.title")}
                icon={CreditCard}
                isActive={isAccountPage("billing")}
              />
              <NavItem
                href={`/${lang}/dashboard/account/security`}
                label={t("account:security.title")}
                icon={Shield}
                isActive={isAccountPage("security")}
              />
              <NavItem
                href={`/${lang}/dashboard/account/personal-data`}
                label={t("account:data.title")}
                icon={Trash}
                isActive={isAccountPage("personal-data")}
              />
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </>
  );
}

function DeveloperMenu({ lang, subSlug }: { lang: string; subSlug?: string }) {
  const { t } = useTranslation(lang);

  return (
    <>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              variant="outline"
              tooltip={t("dashboard:nav.backToDashboard")}
              render={<Link href={`/${lang}/dashboard`} prefetch={false} />}
            >
              <ArrowLeft />
              <span>{t("dashboard:nav.backToDashboard")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>{t("dashboard:nav.developer")}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {/* プロジェクトの作成と編集の画面も、ここに含める。 */}
              <NavItem
                href={`/${lang}/dashboard/developer`}
                label={t("developer:portal.projects")}
                icon={Package}
                isActive={subSlug !== "profile" && subSlug !== "api-keys"}
              />
              <NavItem
                href={`/${lang}/dashboard/developer/profile`}
                label={t("account:profile.title")}
                icon={CircleUser}
                isActive={subSlug === "profile"}
              />
              <NavItem
                href={`/${lang}/dashboard/developer/api-keys`}
                label={t("account:apiKeys.title")}
                icon={KeyRound}
                isActive={subSlug === "api-keys"}
              />
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </>
  );
}

/** サイドバーが隠れるモバイル幅で、開発者コンソールにいることを示す。 */
export function DeveloperConsoleLabel({ lang }: { lang: string }) {
  const { t } = useTranslation(lang);
  const { inDeveloperConsole } = useDashboardLocation();
  if (!inDeveloperConsole) return null;
  return (
    <span className="truncate text-sm text-muted-foreground md:hidden">
      {t("dashboard:nav.developer")}
    </span>
  );
}
