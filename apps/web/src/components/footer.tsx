import { availableLanguages, getTranslation, nativeLanguageNames } from "@beutl/i18n";
import { getLanguageFromPathname } from "@beutl/i18n/language";
import { headers } from "next/headers";
import Image from "next/image";
import Link from "next/link";
import { navHref, socialLinks, type NavLinkKey } from "@/components/site-links";

export default async function Footer({ lang }: { lang: string }) {
  // Middleware is skipped on paths such as /_next. Language links need only
  // its pathname header, with a local homepage fallback when it is absent.
  const pathname = (await headers()).get("x-pathname") || "/";
  const current = getLanguageFromPathname(pathname);
  const langUrl = current ? pathname.slice(current.length + 1) : pathname;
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
        <div className="mt-4 flex justify-between">
          <div className="flex gap-3 flex-wrap">
            {availableLanguages.map((code, index) => (
              <span key={code} className="flex gap-3">
                {index > 0 ? <span>|</span> : null}
                <Link href={`/${code}${langUrl}`} lang={code}>
                  {nativeLanguageNames[code]}
                </Link>
              </span>
            ))}
          </div>
          <p className="text-end">© 2020-{new Date().getFullYear()} b-editor</p>
        </div>
      </div>
    </footer>
  );
}
