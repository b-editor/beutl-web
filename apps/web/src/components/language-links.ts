import { availableLanguages, nativeLanguageNames } from "@beutl/i18n";
import { getLanguageFromPathname } from "@beutl/i18n/language";

export type LanguageLink = { code: string; name: string; href: string };

/**
 * One link per supported language to the same page as `pathname`. Middleware
 * puts the request path in x-pathname; without it (paths it skips, such as
 * /_next) every link goes to that language's homepage.
 */
export function languageLinks(pathname: string | null): LanguageLink[] {
  const path = pathname || "/";
  const current = getLanguageFromPathname(path);
  const rest = current ? path.slice(current.length + 1) : path;
  const suffix = rest === "/" ? "" : rest;
  return availableLanguages.map((code) => ({
    code,
    name: nativeLanguageNames[code] ?? code,
    href: `/${code}${suffix}`,
  }));
}
