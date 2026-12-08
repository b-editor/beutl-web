import Link from "next/link";
import { StandardDrawer } from "./nav-drawer";
import {
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuPrimitive,
  navigationMenuTriggerStyle,
} from "@beutl/ui/ui/navigation-menu";
import { CircleUser } from "lucide-react";
import { cn } from "@beutl/core";
import { auth } from "@/lib/better-auth";
import { getTranslation } from "@beutl/i18n";
import { headers } from "next/headers";
import { navHref, type NavLinkKey } from "@/components/site-links";

export default async function NavBar({ lang }: { lang: string }) {
  const { t } = await getTranslation(lang);
  const session = await auth.api.getSession({ headers: await headers() });

  return (
    <header className="py-2 px-2 md:px-[52px] gap-2 flex sticky top-0 w-full items-center justify-between border-b bg-background z-20">
      <div className="gap-2 flex">
        <StandardDrawer lang={lang} />

        <Link className="decoration-0 flex items-center gap-2 my-auto" href={`/${lang}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            width={28}
            height={28}
            src="/img/logo_mark.png"
            alt="Logo" />
          <h1 className="text-[19px] font-bold tracking-[-0.02em] leading-none">Beutl</h1>
        </Link>
      </div>
      <div>
        <NavigationMenuPrimitive.Root
          className={cn(
            "relative z-10 flex max-w-max flex-1 items-center justify-center",
          )}
        >
          <NavigationMenuList>

            {(["docs", "store"] as NavLinkKey[]).map((key) => (
              <NavigationMenuItem key={key}>
                <NavigationMenuLink
                  asChild
                  className={cn(navigationMenuTriggerStyle(), "max-md:hidden")}
                >
                  <Link
                    href={navHref(key, lang)}
                    prefetch={key === "docs" ? false : undefined}
                  >
                    {t(key)}
                  </Link>
                </NavigationMenuLink>
              </NavigationMenuItem>
            ))}
            {session?.user ? (
              <NavigationMenuItem>
                <NavigationMenuPrimitive.Trigger
                  className={cn(navigationMenuTriggerStyle(), "group")}
                >
                  <CircleUser className="w-5 h-5" />
                </NavigationMenuPrimitive.Trigger>
                <NavigationMenuContent>
                  {/* 個々の画面への導線はダッシュボードのサイドバーが持つので、
                      ここは入口とサインアウトだけに絞る。 */}
                  <ul className="flex flex-col gap-1 p-2 w-auto">
                    {(
                      [
                        {
                          key: "dashboard",
                          href: navHref("dashboard", lang),
                          label: t("dashboard"),
                        },
                        {
                          key: "account",
                          href: `/${lang}/dashboard/account/profile`,
                          label: t("account"),
                        },
                        {
                          key: "signOut",
                          href: `/${lang}/account/sign-out`,
                          label: t("signOut"),
                        },
                      ] as const
                    ).map((item) => (
                      <li key={item.key}>
                        <NavigationMenuLink asChild>
                          <Link
                            href={item.href}
                            className="block whitespace-nowrap select-none space-y-1 rounded-md p-3 leading-none no-underline outline-hidden transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground"
                          >
                            {item.label}
                          </Link>
                        </NavigationMenuLink>
                      </li>
                    ))}
                  </ul>
                </NavigationMenuContent>
              </NavigationMenuItem>
            ) : (

              <NavigationMenuItem>
                <NavigationMenuLink
                  className={cn(navigationMenuTriggerStyle(), "px-2 w-10")}
                  asChild
                >
                  <Link href={`/${lang}/account`}>
                    <CircleUser className="w-5 h-5" />
                  </Link>
                </NavigationMenuLink>
              </NavigationMenuItem>
            )}
          </NavigationMenuList>

          <div className={cn("absolute right-0 top-full flex justify-center")}>
            <NavigationMenuPrimitive.Viewport
              className={cn(
                "origin-top-center relative mt-1.5 h-[var(--radix-navigation-menu-viewport-height)] w-full overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-lg data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-90 md:w-[var(--radix-navigation-menu-viewport-width)]",
              )}
            />
          </div>
        </NavigationMenuPrimitive.Root>
      </div>
    </header>
  );
}
