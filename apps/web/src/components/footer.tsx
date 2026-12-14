import { getTranslation } from "@beutl/i18n";
import { Languages } from "lucide-react";
import { cn } from "@beutl/core";
import { languageLinks } from "@/components/language-links";
import { headers } from "next/headers";
import Image from "next/image";
import Link from "next/link";
import { navHref, socialLinks, type NavLinkKey } from "@/components/site-links";

export default async function Footer({ lang }: { lang: string }) {
  // Middleware is skipped on paths such as /_next. Language links need only
  // its pathname header, with a local homepage fallback when it is absent.
  const pathname = (await headers()).get("x-pathname") || "/";
  const links = languageLinks(pathname);
  const { t } = await getTranslation(lang);

  return (
    <footer className="border-t border-border bg-background">
      <div className="container mx-auto px-6 py-6 md:px-12">
        <div className="flex gap-8">
          {socialLinks.map((social) => (
            <Link key={social.label} href={social.href}>
              <Image
                width={24}
                height={24}
                alt={social.label}
                className="w-5 h-5 invert"
                src={social.iconSrc}
              />
            </Link>
          ))}
        </div>
        <div className="mt-8 flex gap-3 flex-wrap">
          {(
            ["terms", "privacy", "commercialTransactions", "telemetry", "docs"] as NavLinkKey[]
          ).map((key) => (
            <Link key={key} href={navHref(key, lang)}>
              {t(key)}
            </Link>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <nav aria-label={t("language")} className="flex items-start gap-2 text-sm">
            <Languages
              className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <ul className="flex flex-wrap gap-x-3 gap-y-1">
              {links.map((link) => (
                <li key={link.code}>
                  <Link
                    href={link.href}
                    hrefLang={link.code}
                    lang={link.code}
                    // Every page shows these; prefetching all thirteen on each view is wasted work.
                    prefetch={false}
                    aria-current={link.code === lang ? "true" : undefined}
                    className={cn(
                      "text-muted-foreground hover:text-foreground",
                      link.code === lang && "font-semibold text-foreground",
                    )}
                  >
                    {link.name}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <p className="text-end">© 2020-{new Date().getFullYear()} b-editor</p>
        </div>
      </div>
    </footer>
  );
}
