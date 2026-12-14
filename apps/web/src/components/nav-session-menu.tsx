"use client";

import Link from "next/link";
import { CircleUser } from "lucide-react";
import {
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuTrigger,
  NavigationMenuContent,
  navigationMenuTriggerStyle,
} from "@beutl/ui/ui/navigation-menu";
import { useSession } from "@/lib/auth-client";
import { cn } from "@beutl/core";

/**
 * セッション依存のメニューだけをクライアントで解決する。
 * NavBar がサーバーで getSession を読むと全公開ページが動的化し、
 * HTML が no-store になるため、ここに切り出してサーバー側は静的に保つ。
 */
export function NavSessionMenu({
  lang,
  labels,
}: {
  lang: string;
  labels: { dashboard: string; account: string; signOut: string };
}) {
  const { data: session, isPending } = useSession();

  if (isPending || !session?.user) {
    return (
      <NavigationMenuItem>
        <NavigationMenuLink
          className={cn(navigationMenuTriggerStyle(), "px-2 w-10")}
          render={<Link href={`/${lang}/account`} />}
        >
          <CircleUser className="w-5 h-5" />
        </NavigationMenuLink>
      </NavigationMenuItem>
    );
  }

  const items = [
    { href: `/${lang}/dashboard`, label: labels.dashboard },
    { href: `/${lang}/dashboard/account/profile`, label: labels.account },
    { href: `/${lang}/account/sign-out`, label: labels.signOut },
  ];

  return (
    <NavigationMenuItem>
      <NavigationMenuTrigger>
        <CircleUser className="w-5 h-5" />
      </NavigationMenuTrigger>
      <NavigationMenuContent align="end">
        {/* 個々の画面への導線はダッシュボードのサイドバーが持つので、
            ここは入口とサインアウトだけに絞る。 */}
        <ul className="flex flex-col gap-1 p-2 w-auto">
          {items.map((item) => (
            <li key={item.href}>
              <NavigationMenuLink
                className="block whitespace-nowrap select-none space-y-1 rounded-md p-3 leading-none no-underline outline-hidden transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground"
                render={<Link href={item.href} />}
              >
                {item.label}
              </NavigationMenuLink>
            </li>
          ))}
        </ul>
      </NavigationMenuContent>
    </NavigationMenuItem>
  );
}
