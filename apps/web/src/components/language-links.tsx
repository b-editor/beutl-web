"use client";

import { Suspense, type ComponentProps } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { availableLanguages } from "@beutl/i18n/settings";

/** The current page's path in `code`: the language prefix swapped, the query kept. */
export function languageHref(pathname: string | null, code: string, search = ""): string {
  const path = pathname || "/";
  const current = availableLanguages.find(
    (lang) => path === `/${lang}` || path.startsWith(`/${lang}/`),
  );
  const rest = current ? path.slice(current.length + 1) : path;
  const query = search ? `?${search}` : "";
  return `/${code}${rest === "/" ? "" : rest}${query}`;
}

type LanguageLinkProps = Omit<ComponentProps<typeof Link>, "href"> & { code: string };

function LinkWithQuery({ code, ...props }: LanguageLinkProps) {
  const search = useSearchParams()?.toString() ?? "";
  return <Link href={languageHref(usePathname(), code, search)} {...props} />;
}

function LinkWithoutQuery({ code, ...props }: LanguageLinkProps) {
  return <Link href={languageHref(usePathname(), code)} {...props} />;
}

/**
 * A link to the page being viewed, in another language. It reads the path in
 * the browser, because the header and footer sit in layouts that client-side
 * navigation keeps mounted: a path read on the server would stay the first
 * page's.
 */
export function LanguageLink(props: LanguageLinkProps) {
  // useSearchParams suspends during static rendering; until it resolves, the
  // link points at the page without its query.
  return (
    <Suspense fallback={<LinkWithoutQuery {...props} />}>
      <LinkWithQuery {...props} />
    </Suspense>
  );
}
