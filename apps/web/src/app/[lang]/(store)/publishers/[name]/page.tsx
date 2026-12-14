import { Card, CardContent } from "@beutl/ui/ui/card";
import { retrievePublishedPackages } from "./actions";
import { cache } from "react";
import type { Metadata } from "next";
import { Badge } from "@beutl/ui/ui/badge";
import { Separator } from "@beutl/ui/ui/separator";
import { formatAmount, visiblePackageTags } from "@beutl/core";
import { getTranslation } from "@beutl/i18n";
import { contentImageSources } from "@/lib/content-image";
import { JsonLd, absoluteUrl, breadcrumbJsonLd } from "@/components/json-ld";
import { absoluteCanonical, currentSeoPathname, seoAlternatesFor } from "@/lib/seo";

const getPublishedPackages = cache((name: string, lang: string) =>
  retrievePublishedPackages(name, lang),
);

export async function generateMetadata(
  props: PageProps<"/[lang]/publishers/[name]">,
): Promise<Metadata> {
  const { lang, name } = await props.params;
  const { displayName, items: packages } = await getPublishedPackages(name, lang);
  const { t } = await getTranslation(lang);
  // メタデータはReactが属性をエスケープするため、i18next側の二重エスケープを切る。
  const raw = { interpolation: { escapeValue: false } } as const;
  const title = t("store:packagesCreatedByName", { name: displayName, ...raw });
  const description = t("store:publisherPackagesDescription", {
    name: displayName,
    count: packages.length,
    ...raw,
  });
  const seo = seoAlternatesFor(lang, await currentSeoPathname());
  return {
    title,
    description,
    alternates: seo?.alternates,
    openGraph: {
      ...(seo ? { url: absoluteCanonical(seo.canonical) } : {}),
      title,
      description,
    },
  };
}

export default async function Page(props: PageProps<"/[lang]/publishers/[name]">) {
  const params = await props.params;

  const { lang, name } = params;

  const { items: packages, displayName } = await getPublishedPackages(name, lang);
  const { t } = await getTranslation(lang);

  const publisherPath = `/${lang}/publishers/${encodeURIComponent(name)}`;
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "ItemList",
        name: t("store:packagesCreatedByName", { name: displayName }),
        url: absoluteUrl(publisherPath),
        numberOfItems: packages.length,
        itemListElement: packages.map((item, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: item.displayName || item.name,
          url: absoluteUrl(`/${lang}/store/${encodeURIComponent(item.name)}`),
        })),
      },
      breadcrumbJsonLd([
        { name: "Beutl", path: `/${lang}` },
        { name: t("store"), path: `/${lang}/store` },
        { name: displayName, path: publisherPath },
      ]),
    ],
  };

  return (
    <div className="container max-w-6xl mx-auto px-2">
      <JsonLd data={structuredData} />
      <h1 className="text-3xl font-semibold mx-4 py-6">
        {t("store:packagesCreatedByName", { name: displayName })}
      </h1>
      <div className="flex flex-wrap">
        {packages.map((item) => {
          const tags = visiblePackageTags(item.tags);

          return (
            <a
              href={`/store/${item.name}`}
              className="text-start p-2 basis-full sm:basis-1/2 md:basis-1/3"
              key={item.id}
            >
              <Card className="h-full">
                <CardContent className="p-6 h-full flex flex-col gap-2 justify-between">
                  <div>
                    <div className="flex w-full">
                      <div className="flex-3">
                        <h2 className="text-xl font-semibold">{item.displayName || item.name}</h2>
                        <span className="text-muted-foreground">{item.userName}</span>
                      </div>
                      {item.iconFileUrl && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          className="flex-1 w-16 h-16 max-w-16 max-h-16 rounded-md"
                          alt="Package icon"
                          {...contentImageSources(item.iconFileUrl, "icon")}
                          width={64}
                          height={64}
                          loading="lazy"
                          decoding="async"
                        />
                      )}
                      {!item.iconFileUrl && <div className="w-16 h-16 rounded-md bg-secondary" />}
                    </div>
                    <p className="text-sm mt-2">{item.shortDescription}</p>
                  </div>
                  <div className="overflow-x-clip relative h-6">
                    <div className="flex gap-2 absolute">
                      <Badge variant="secondary" className="text-nowrap">
                        {item.price
                          ? formatAmount(item.price.price, item.price.currency, lang)
                          : t("store:free")}
                      </Badge>
                      {tags.length > 0 && (
                        <Separator orientation="vertical" className="h-auto my-1" />
                      )}
                      {tags.map((tag) => (
                        <Badge variant="outline" className="border-input text-nowrap" key={tag}>
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </a>
          );
        })}
      </div>
    </div>
  );
}
