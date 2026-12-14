import { Check, Menu } from "lucide-react";
import { headers } from "next/headers";
import Image from "next/image";
import { Button } from "@beutl/ui/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@beutl/ui/ui/sheet";
import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  navigationMenuTriggerStyle,
} from "@beutl/ui/ui/navigation-menu";
import Link from "next/link";
import { cn } from "@beutl/core";
import { getTranslation } from "@beutl/i18n";
import { navHref, socialLinks, type NavLinkKey } from "@/components/site-links";
import { languageLinks } from "@/components/language-links";

export async function StandardDrawer({ lang }: { lang: string }) {
  const { t } = await getTranslation(lang);
  const languages = languageLinks((await headers()).get("x-pathname"));
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            className="w-9 h-9 md:hidden"
            variant="ghost"
            size="icon"
            aria-label={t("openMenu")}
          />
        }
      >
        <Menu className="h-4 w-4" />
      </SheetTrigger>
      <SheetContent side="left">
        <div className="h-full flex flex-col justify-between gap-4 overflow-y-auto">
          <div>
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="ml-2" width={28} height={28} src="/img/logo_mark.png" alt="Logo" />
                <span className="text-[19px] font-bold tracking-[-0.02em] leading-none">Beutl</span>
              </SheetTitle>
            </SheetHeader>

            <NavigationMenu className="flex-col items-stretch max-w-full pt-4">
              <NavigationMenuList className="flex-col items-stretch space-x-0">
                {(
                  [
                    "docs",
                    "store",
                    "terms",
                    "privacy",
                    "commercialTransactions",
                    "telemetry",
                  ] as NavLinkKey[]
                ).map((key) => (
                  <NavigationMenuItem key={key}>
                    <NavigationMenuLink
                      className={cn(navigationMenuTriggerStyle(), "w-full justify-start")}
                      render={
                        <Link
                          href={navHref(key, lang)}
                          prefetch={key === "docs" ? false : undefined}
                        />
                      }
                    >
                      {t(key)}
                    </NavigationMenuLink>
                  </NavigationMenuItem>
                ))}
              </NavigationMenuList>
            </NavigationMenu>
          </div>

          <div className="flex flex-col gap-4">
            <nav aria-label={t("language")}>
              <h3>{t("language")}</h3>
              <ul className="mt-1 grid grid-cols-2">
                {languages.map((link) => {
                  const current = link.code === lang;
                  return (
                    <li key={link.code}>
                      <Link
                        href={link.href}
                        hrefLang={link.code}
                        lang={link.code}
                        prefetch={false}
                        aria-current={current ? "true" : undefined}
                        className={cn(
                          "flex items-center gap-2 rounded-md py-1.5 pl-2 pr-2 text-sm leading-tight hover:bg-accent hover:text-accent-foreground",
                          current && "font-semibold",
                        )}
                      >
                        <Check
                          className={cn("w-4 h-4 shrink-0", current ? "opacity-100" : "opacity-0")}
                          aria-hidden="true"
                        />
                        {link.name}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
            <div>
              <h3>{t("socials")}</h3>
              <NavigationMenu className="flex-col items-stretch max-w-full">
                <NavigationMenuList className="flex-col items-stretch space-x-0">
                  {socialLinks.map((social) => (
                    <NavigationMenuItem key={social.label}>
                      <NavigationMenuLink
                        className={cn(navigationMenuTriggerStyle(), "w-full justify-start")}
                        render={<Link href={social.href} />}
                      >
                        <Image
                          width={24}
                          height={24}
                          alt={social.label}
                          className="w-5 h-5 invert mr-2"
                          src={social.iconSrc}
                        />
                        {social.label}
                      </NavigationMenuLink>
                    </NavigationMenuItem>
                  ))}
                </NavigationMenuList>
              </NavigationMenu>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
