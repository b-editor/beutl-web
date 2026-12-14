import type { MetadataRoute } from "next";
import { getDb } from "@beutl/db";
import { availableLanguages, defaultLanguage } from "@beutl/i18n";

// vinext のメタデータルートは /sitemap.xml に解決される。ロケールrewriteを
// 受けないよう、localeMiddleware 側でこのパスを除外している。

// Same precedence as the metadata base: explicit override, then the
// production worker var, then the production origin.
function siteOrigin(): string {
  const raw =
    process.env.METADATA_BASE_URL || process.env.PUBLIC_ORIGIN || "https://beutl.beditor.net";
  return raw.replace(/\/$/u, "");
}

function url(path: string): string {
  return `${siteOrigin()}${path}`;
}

type LocalizedEntryOptions = {
  languages?: readonly string[];
  lastModified?: Date;
  changeFrequency?: MetadataRoute.Sitemap[number]["changeFrequency"];
  priority?: number;
};

/** One <url> per language for a lang-less path, cross-linked via alternates. */
function localizedEntries(
  path: string,
  options: LocalizedEntryOptions = {},
): MetadataRoute.Sitemap {
  const languages = options.languages ?? availableLanguages;
  const localized = (code: string) => (path === "/" ? `/${code}` : `/${code}${path}`);
  const alternates = {
    languages: {
      ...Object.fromEntries(languages.map((code) => [code, url(localized(code))])),
      "x-default": url(localized(defaultLanguage)),
    },
  };
  return languages.map((code) => ({
    url: url(localized(code)),
    lastModified: options.lastModified,
    changeFrequency: options.changeFrequency,
    priority: options.priority,
    alternates,
  }));
}

const DOC_LANGUAGES = ["ja", "en"] as const;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = [
    ...localizedEntries("/", { changeFrequency: "weekly", priority: 1 }),
    ...localizedEntries("/store", { changeFrequency: "daily", priority: 0.9 }),
    ...localizedEntries("/docs/privacy", {
      languages: DOC_LANGUAGES,
      changeFrequency: "yearly",
      priority: 0.3,
    }),
    ...localizedEntries("/docs/terms", {
      languages: DOC_LANGUAGES,
      changeFrequency: "yearly",
      priority: 0.3,
    }),
    ...localizedEntries("/docs/telemetry", {
      languages: DOC_LANGUAGES,
      changeFrequency: "yearly",
      priority: 0.3,
    }),
    ...localizedEntries("/docs/specified-commercial-transactions-act", {
      languages: DOC_LANGUAGES,
      changeFrequency: "yearly",
      priority: 0.3,
    }),
  ];

  try {
    const db = await getDb();
    const [userPackages, developmentPackages] = await Promise.all([
      db.package.findMany({
        where: { published: true, audience: "USER" },
        select: {
          name: true,
          updatedAt: true,
          user: { select: { Profile: { select: { userName: true } } } },
        },
      }),
      // 詳細ページは公開中のリリースが無いと404になるため、条件を揃える。
      db.package.findMany({
        where: {
          published: true,
          audience: "DEVELOPMENT",
          Release: {
            some: {
              published: true,
              nugetListed: true,
              nugetMetadataInvalid: false,
              fileId: { not: null },
            },
          },
        },
        select: { name: true, updatedAt: true },
      }),
    ]);

    for (const pkg of userPackages) {
      entries.push(
        ...localizedEntries(`/store/${encodeURIComponent(pkg.name)}`, {
          lastModified: pkg.updatedAt,
          changeFrequency: "weekly",
          priority: 0.8,
        }),
      );
    }

    const publishers = new Set(
      userPackages
        .map((pkg) => pkg.user.Profile?.userName)
        .filter((name): name is string => Boolean(name)),
    );
    for (const userName of publishers) {
      entries.push(
        ...localizedEntries(`/publishers/${encodeURIComponent(userName)}`, {
          changeFrequency: "weekly",
          priority: 0.5,
        }),
      );
    }

    for (const pkg of developmentPackages) {
      entries.push(
        ...localizedEntries(`/packages/${encodeURIComponent(pkg.name)}`, {
          lastModified: pkg.updatedAt,
          changeFrequency: "weekly",
          priority: 0.7,
        }),
      );
    }
  } catch (error) {
    // サイトマップ自体は静的ページ分だけでも返し続ける。
    console.error("[sitemap] could not load packages; serving static entries only:", error);
  }

  return entries;
}
