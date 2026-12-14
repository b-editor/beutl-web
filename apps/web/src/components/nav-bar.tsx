import Link from "next/link";
import { StandardDrawer } from "./nav-drawer";
import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  navigationMenuTriggerStyle,
} from "@beutl/ui/ui/navigation-menu";
import { cn } from "@beutl/core";
import { getTranslation } from "@beutl/i18n";
import { NavSessionMenu } from "@/components/nav-session-menu";
import { navHref, type NavLinkKey } from "@/components/site-links";
import { LanguageMenu } from "@/components/language-menu";

export default async function NavBar({ lang }: { lang: string }) {
  const { t } = await getTranslation(lang);

  return (
    <header className="py-2 px-2 md:px-[52px] gap-2 flex sticky top-0 w-full items-center justify-between border-b bg-background z-20">
      <div className="gap-2 flex">
        <StandardDrawer lang={lang} />

        <Link className="decoration-0 flex items-center gap-2 my-auto" href={`/${lang}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img width={28} height={28} src="/img/logo_mark.png" alt="Logo" />
          <span className="text-[19px] font-bold tracking-[-0.02em] leading-none">Beutl</span>
        </Link>
      </div>
      <div>
        <NavigationMenu>
          <NavigationMenuList>
            {(["docs", "store"] as NavLinkKey[]).map((key) => (
              <NavigationMenuItem key={key}>
                <NavigationMenuLink
                  className={cn(navigationMenuTriggerStyle(), "max-md:hidden")}
                  render={
                    <Link href={navHref(key, lang)} prefetch={key === "docs" ? false : undefined} />
                  }
                >
                  {t(key)}
                </NavigationMenuLink>
              </NavigationMenuItem>
            ))}
            <LanguageMenu lang={lang} />
            <NavSessionMenu
              lang={lang}
              labels={{
                dashboard: t("dashboard"),
                account: t("account"),
                signOut: t("signOut"),
              }}
            />
          </NavigationMenuList>
        </NavigationMenu>
      </div>
    </header>
  );
}
