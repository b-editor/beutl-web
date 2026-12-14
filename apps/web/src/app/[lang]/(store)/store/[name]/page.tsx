import { ClientPage } from "./components";
import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { compareNugetVersions, getPackageType, isZeroDecimalCurrency } from "@beutl/core";
import { getTranslation } from "@beutl/i18n";
import { JsonLd, absoluteUrl, breadcrumbJsonLd } from "@/components/json-ld";
import { auth } from "@/lib/better-auth";
import { guessCurrency } from "@/lib/currency";
import { selectPricing } from "@beutl/core";
import { packageOwned, packagePaied, retrievePackage, retrievePrices } from "@/lib/store-utils";
import { headers } from "next/headers";
import { firstSearchParam } from "@/lib/search-params";
import { absoluteUrl } from "@/lib/site-origin";
import { absoluteCanonical, currentSeoPathname, seoAlternatesFor } from "@/lib/seo";

const getPackage = cache((name: string, lang: string) => retrievePackage(name, lang));

type Props = PageProps<"/[lang]/store/[name]">;

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { name, lang } = await props.params;
  const pkg = await getPackage(name, lang);
  if (!pkg) {
    return {};
  }
  const title = pkg.displayName || name;
  // 子の openGraph は親を置き換えるため、画像もここで解決する。
  // スクリーンショット優先、次点でアイコン、最後に言語別デフォルト。
  const screenshot = pkg.PackageScreenshot?.[0]?.url;
  const image = screenshot ?? pkg.iconFileUrl;
  const images = image
    ? [{ url: absoluteUrl(image), alt: title }]
    : [
        {
          url: absoluteUrl(`/img/ogp-${lang === "ja" ? "ja" : "en"}.png`),
          width: 2400,
          height: 1260,
          alt: "Beutl",
        },
      ];
  const seo = seoAlternatesFor(lang, await currentSeoPathname());
  return {
    title,
    description: pkg.shortDescription,
    alternates: seo?.alternates,
    openGraph: {
      ...(seo ? { url: absoluteCanonical(seo.canonical) } : {}),
      type: "website",
      title,
      description: pkg.shortDescription,
      images,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description: pkg.shortDescription,
      images,
    },
  };
}

export default async function Page(props: Props) {
  const searchParams = await props.searchParams;

  const message = firstSearchParam(searchParams.message);

  const params = await props.params;

  const { lang, name } = params;

  const pkg = await getPackage(name, lang);
  if (!pkg) {
    notFound();
  }
  pkg.Release.sort((a, b) => {
    return compareNugetVersions(b.version, a.version);
  });
  const currencyP = guessCurrency();
  const prices = await retrievePrices(pkg.id);
  const currency = await currencyP;
  const price = selectPricing(prices, currency);
  const session = await auth.api.getSession({ headers: await headers() });
  let owned = false;
  let paied = false;
  if (session?.user?.id) {
    [owned, paied] = await Promise.all([
      packageOwned(pkg.id, session.user.id),
      packagePaied(pkg.id, session.user.id),
    ]);
  }

  const { t } = await getTranslation(lang);
  const packageUrl = `/${lang}/store/${encodeURIComponent(pkg.name)}`;
  const publisherName = pkg.user.Profile?.userName;
  const screenshot = pkg.PackageScreenshot?.[0]?.url;
  const categoryByType = {
    extension: "Extension",
    material: "Material",
    template: "Template",
    both: "Extension",
  } as const;
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: pkg.displayName || pkg.name,
        url: absoluteUrl(packageUrl),
        description: pkg.shortDescription,
        applicationCategory: categoryByType[getPackageType(pkg.tags)],
        ...(pkg.Release[0]?.version ? { softwareVersion: pkg.Release[0].version } : {}),
        ...(screenshot ? { screenshot: absoluteUrl(screenshot) } : {}),
        ...(publisherName
          ? {
              author: {
                "@type": "Person",
                name: publisherName,
                url: absoluteUrl(`/${lang}/publishers/${encodeURIComponent(publisherName)}`),
              },
            }
          : {}),
        offers: {
          "@type": "Offer",
          url: absoluteUrl(packageUrl),
          price: price
            ? String(isZeroDecimalCurrency(price.currency) ? price.price : price.price / 100)
            : "0",
          priceCurrency: price?.currency ?? "USD",
        },
      },
      breadcrumbJsonLd([
        { name: "Beutl", path: `/${lang}` },
        { name: t("store"), path: `/${lang}/store` },
        { name: pkg.displayName || pkg.name, path: packageUrl },
      ]),
    ],
  };

  return (
    <>
      <JsonLd data={structuredData} />
      <ClientPage
        pkg={pkg}
        owned={owned}
        message={message === "PleaseOpenDesktopApp" ? message : undefined}
        lang={lang}
        price={price}
        paied={paied}
      />
    </>
  );
}
