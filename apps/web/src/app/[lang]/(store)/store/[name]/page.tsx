import { ClientPage } from "./components";
import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { compareNugetVersions } from "@beutl/core";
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

  return (
    <ClientPage
      pkg={pkg}
      owned={owned}
      message={message === "PleaseOpenDesktopApp" ? message : undefined}
      lang={lang}
      price={price}
      paied={paied}
    />
  );
}
