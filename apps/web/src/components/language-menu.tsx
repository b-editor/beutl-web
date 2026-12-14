import Link from "next/link";
import { headers } from "next/headers";
import { Check, Languages } from "lucide-react";
import { cn } from "@beutl/core";
import { getTranslation, nativeLanguageNames } from "@beutl/i18n";
import {
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuTrigger,
} from "@beutl/ui/ui/navigation-menu";
import { languageLinks } from "@/components/language-links";

/** The header's language switcher on wide screens: the current language, opening a list of the others. */
export async function LanguageMenu({ lang }: { lang: string }) {
  const { t } = await getTranslation(lang);
  const links = languageLinks((await headers()).get("x-pathname"));

  return (
    // On narrow screens the drawer's language list takes its place.
    <NavigationMenuItem className="max-md:hidden">
      <NavigationMenuTrigger className="px-3" aria-label={t("language")}>
        <Languages className="w-4 h-4" aria-hidden="true" />
        <span className="ml-2">{nativeLanguageNames[lang] ?? lang}</span>
      </NavigationMenuTrigger>
      <NavigationMenuContent align="end">
        <ul className="grid grid-cols-2 gap-1 p-2 w-max" aria-label={t("language")}>
          {links.map((link) => {
            const current = link.code === lang;
            return (
              <li key={link.code}>
                <NavigationMenuLink
                  className={cn(
                    "flex items-center gap-2 whitespace-nowrap select-none rounded-md py-2 pl-2 pr-4 text-sm leading-none no-underline outline-hidden transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground",
                    current && "font-semibold",
                  )}
                  render={
                    <Link
                      href={link.href}
                      hrefLang={link.code}
                      lang={link.code}
                      prefetch={false}
                      aria-current={current ? "true" : undefined}
                    />
                  }
                >
                  <Check
                    className={cn("w-4 h-4 shrink-0", current ? "opacity-100" : "opacity-0")}
                    aria-hidden="true"
                  />
                  {link.name}
                </NavigationMenuLink>
              </li>
            );
          })}
        </ul>
      </NavigationMenuContent>
    </NavigationMenuItem>
  );
}
