import type { Metadata } from "next";
import { headers } from "next/headers";
import { availableLanguages, getTranslation } from "@beutl/i18n";
import type { DownloadCtaProps } from "@/components/landing/download-cta";
import { DOWNLOAD_SECTION_ID } from "@/components/landing/download-list";
import LandingPage from "@/components/landing/landing-page";
import { detectPlatform } from "@/lib/app-download";
import { retrieveLatestAppReleaseForLanding } from "@/lib/app-release";
import { retrieveLatestPackagesForLanding } from "@/lib/store-utils";
import { JsonLd } from "@/components/json-ld";
import { publicPageMetadata } from "@/lib/seo";
import { absoluteUrl } from "@/lib/site-origin";
import { socialLinks } from "@/components/site-links";

export async function generateMetadata(props: PageProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await props.params;
  const { t } = await getTranslation(lang);
  return publicPageMetadata({
    lang,
    path: "/",
    title: t("main:homeTitle"),
    description: t("main:description"),
  });
}

const LANDING_PACKAGE_COUNT = 6;
const RELEASES_HREF = "https://github.com/b-editor/beutl/releases";
const GITHUB_HREF = "https://github.com/b-editor/beutl";

export default async function Home(props: PageProps<"/[lang]">) {
  const { lang } = await props.params;
  const [{ t }, packages, release, requestHeaders] = await Promise.all([
    getTranslation(lang),
    retrieveLatestPackagesForLanding(LANDING_PACKAGE_COUNT, lang),
    retrieveLatestAppReleaseForLanding(),
    headers(),
  ]);

  // Without a registered release the button keeps its old destination.
  const downloadCta: DownloadCtaProps = {
    version: release?.version ?? null,
    downloads: release?.downloads ?? [],
    initialPlatform: detectPlatform(
      requestHeaders.get("user-agent"),
      requestHeaders.get("sec-ch-ua-platform"),
    ),
    fallbackHref: release ? `#${DOWNLOAD_SECTION_ID}` : `${RELEASES_HREF}/latest`,
    otherDownloadsHref: `#${DOWNLOAD_SECTION_ID}`,
    texts: {
      download: t("main:download"),
      downloadFor: {
        win: t("main:downloadForWindows"),
        osx: t("main:downloadForMacos"),
        linux: t("main:downloadForLinux"),
      },
      otherDownloads: t("main:otherDownloads"),
    },
  };

  // 組織とサイトは言語ごとに分かれない。検索結果のサイト名はドメイン直下を指す WebSite
  // から決まるので、/ja や /en ではなく、どの言語でも同じルートの URL を書く。
  const siteUrl = absoluteUrl("/");
  const organizationId = absoluteUrl("/#organization");
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": organizationId,
        name: "Beutl",
        url: siteUrl,
        logo: absoluteUrl("/img/logo_mark.png"),
        sameAs: socialLinks.map((link) => link.href),
      },
      {
        "@type": "WebSite",
        "@id": absoluteUrl("/#website"),
        url: siteUrl,
        name: "Beutl",
        inLanguage: availableLanguages,
        publisher: { "@id": organizationId },
      },
      {
        "@type": "SoftwareApplication",
        name: "Beutl",
        alternateName: "ビュートル",
        url: absoluteUrl(`/${lang}`),
        applicationCategory: "MultimediaApplication",
        operatingSystem: "Windows, macOS, Linux",
        description: t("main:description"),
        ...(release?.version ? { softwareVersion: release.version } : {}),
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
        downloadUrl: `${RELEASES_HREF}/latest`,
        screenshot: absoluteUrl("/img/editor-screenshot.webp"),
        author: { "@id": organizationId },
      },
    ],
  };

  return (
    <>
      <JsonLd data={structuredData} />
      <LandingPage
        t={t}
        lang={lang}
        cta={downloadCta}
        packages={packages}
        releasesHref={RELEASES_HREF}
        githubHref={GITHUB_HREF}
      />
    </>
  );
}
