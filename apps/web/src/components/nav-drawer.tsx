import { Check, ChevronDown, Languages, Menu } from "lucide-react";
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
import { availableLanguages, getTranslation, nativeLanguageNames } from "@beutl/i18n";
import { Popover, PopoverContent, PopoverTrigger } from "@beutl/ui/ui/popover";
import { navHref, socialLinks, type NavLinkKey } from "@/components/site-links";
import { LanguageLink } from "@/components/language-links";

export async function StandardDrawer({ lang }: { lang: string }) {
  const { t } = await getTranslation(lang);
  const languageName = nativeLanguageNames[lang] ?? lang;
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
            <Popover>
              <PopoverTrigger
                className={cn(navigationMenuTriggerStyle(), "w-full justify-start gap-2")}
                aria-label={`${t("language")}: ${languageName}`}
              >
                <Languages className="w-4 h-4 shrink-0" aria-hidden="true" />
                {languageName}
                <ChevronDown className="ml-auto h-3 w-3" aria-hidden="true" />
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="start"
                className="w-auto max-h-(--available-height) overflow-y-auto p-2"
              >
                <ul className="grid grid-cols-2 gap-1" aria-label={t("language")}>
                  {availableLanguages.map((code) => {
                    const current = code === lang;
                    return (
                      <li key={code}>
                        <LanguageLink
                          code={code}
                          hrefLang={code}
                          lang={code}
                          prefetch={false}
                          aria-current={current ? "true" : undefined}
                          className={cn(
                            "flex items-center gap-2 whitespace-nowrap rounded-md py-2 pl-2 pr-3 text-sm leading-none hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground focus:outline-hidden",
                            current && "font-semibold",
                          )}
                        >
                          <Check
                            className={cn(
                              "w-4 h-4 shrink-0",
                              current ? "opacity-100" : "opacity-0",
                            )}
                            aria-hidden="true"
                          />
                          {nativeLanguageNames[code]}
                        </LanguageLink>
                      </li>
                    );
                  })}
                </ul>
              </PopoverContent>
            </Popover>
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
