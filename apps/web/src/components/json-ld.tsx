/**
 * JSON-LD structured data. The `<` escape keeps package-authored text
 * (descriptions, titles) from terminating the script element.
 */
export function JsonLd({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

/** Public origin for absolute structured-data URLs (same precedence as metadataBase). */
export function siteOrigin(): string {
  const raw =
    process.env.METADATA_BASE_URL || process.env.PUBLIC_ORIGIN || "https://beutl.beditor.net";
  return raw.replace(/\/$/u, "");
}

export function absoluteUrl(path: string): string {
  return new URL(path, `${siteOrigin()}/`).toString();
}

export function breadcrumbJsonLd(items: { name: string; path: string }[]): Record<string, unknown> {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}
