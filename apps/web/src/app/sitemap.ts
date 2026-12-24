import type { MetadataRoute } from "next";
import { getDb } from "@beutl/db";
import { availableLanguages } from "@beutl/i18n";
import { hreflangPaths, LEGAL_PAGE_LANGUAGES, localizedPath, SDK_LISTING_PATH } from "@/lib/seo";
import { absoluteUrl } from "@/lib/site-origin";

// vinext のメタデータルートは /sitemap.xml に解決される。ロケールrewriteを
// 受けないよう、localeMiddleware 側でこのパスを除外している。

// 指定しないと、デプロイ後の最初の1回の結果が次のデプロイまで (最長30日) KV から
// 返り続け、そのあいだに公開したパッケージが載らない。DB に届かなかったときの
// 静的ページだけの結果も、同じように残ってしまう。
export const dynamic = "force-dynamic";

type LocalizedEntryOptions = {
  languages?: readonly string[];
  lastModified?: Date;
  changeFrequency?: MetadataRoute.Sitemap[number]["changeFrequency"];
  priority?: number;
};

/** One <url> per language for a lang-less path, cross-linked via alternates. */
function localizedEntries(
  path: string,
  { languages = availableLanguages, ...entry }: LocalizedEntryOptions = {},
): MetadataRoute.Sitemap {
  const alternates = {
    languages: Object.fromEntries(
      Object.entries(hreflangPaths(path, languages)).map(([code, localized]) => [
        code,
        absoluteUrl(localized),
      ]),
    ),
  };
  return languages.map((code) => ({
    ...entry,
    url: absoluteUrl(localizedPath(code, path)),
    alternates,
  }));
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const legalPage = {
    languages: LEGAL_PAGE_LANGUAGES,
    changeFrequency: "yearly",
    priority: 0.3,
  } as const;
  const entries: MetadataRoute.Sitemap = [
    ...localizedEntries("/", { changeFrequency: "weekly", priority: 1 }),
    ...localizedEntries("/store", { changeFrequency: "daily", priority: 0.9 }),
    ...localizedEntries(SDK_LISTING_PATH, { changeFrequency: "weekly", priority: 0.6 }),
    ...localizedEntries("/docs/privacy", legalPage),
    ...localizedEntries("/docs/terms", legalPage),
    ...localizedEntries("/docs/telemetry", legalPage),
    ...localizedEntries("/docs/specified-commercial-transactions-act", legalPage),
  ];

  try {
    const db = await getDb();
    const [userPackages, developmentPackages, publications] = await Promise.all([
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
      // 版ごとの公開日時。リリースを公開しても Package.updatedAt は変わらないことがあり、
      // Release の日時は下書きを作った日時と、ダウンロードのたびに変わる日時しか無い。
      db.publishedPackageVersion.groupBy({ by: ["name"], _max: { createdAt: true } }),
    ]);
    const publishedAt = new Map(publications.map((row) => [row.name, row._max.createdAt]));
    const lastModified = (pkg: { name: string; updatedAt: Date }) => {
      // こちらの表は名前を小文字で持つ。
      const published = publishedAt.get(pkg.name.toLowerCase());
      return published && published > pkg.updatedAt ? published : pkg.updatedAt;
    };

    for (const pkg of userPackages) {
      entries.push(
        ...localizedEntries(`/store/${encodeURIComponent(pkg.name)}`, {
          lastModified: lastModified(pkg),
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
          lastModified: lastModified(pkg),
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
