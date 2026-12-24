import Link from "next/link";
import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { ArrowLeft, Download, ExternalLink, PackageOpen } from "lucide-react";
import {
  findNugetPackage,
  findNugetPackageVersions,
  findNugetVersion,
  tryReleaseMetadata,
  sortNugetReleases,
} from "@beutl/api/nuget/catalog";
import {
  authoredNugetDescription,
  InvalidNugetIdentityError,
  NUGET_ORIGIN,
  nugetPackageUrl,
  normalizeNugetId,
  normalizeNugetVersion,
} from "@beutl/core";
import { getTranslation } from "@beutl/i18n";
import { Button } from "@beutl/ui/ui/button";
import { Badge } from "@beutl/ui/ui/badge";
import { Markdown } from "@beutl/ui/ui/markdown";
import { firstSearchParam } from "@/lib/search-params";
import { JsonLd, breadcrumbJsonLd } from "@/components/json-ld";
import { publicPageMetadata, SDK_LISTING_PATH } from "@/lib/seo";
import { absoluteUrl } from "@/lib/site-origin";

const safeUrl = (value: string) => (/^https?:\/\//iu.test(value) ? value : null);

function truncateForDescription(text: string, max = 160): string {
  const trimmed = text.trim();
  const chars = [...trimmed];
  return chars.length <= max
    ? trimmed
    : `${chars
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`;
}

// generateMetadata と Page で共有する。バージョン未指定なら公開中の最新版。
const getNugetDetail = cache(async (name: string, version?: string) => {
  const pkg = await findNugetPackageVersions(name, "DEVELOPMENT");
  if (!pkg?.Release.length) return null;
  const releases = sortNugetReleases(pkg.Release);
  const listed = releases.filter((r) => r.nugetListed);
  const candidates = version ? [findNugetVersion(pkg, version)] : listed;
  const readVersion = async (candidate: { version: string }) => {
    const record = await findNugetPackage(name, "DEVELOPMENT", candidate.version);
    const release = record?.Release[0];
    if (!release) return null;
    const data = await tryReleaseMetadata(pkg, release);
    return data ? { release, ...data } : null;
  };
  let selected: Awaited<ReturnType<typeof readVersion>> = null;
  for (const candidate of candidates) {
    if (candidate) selected = await readVersion(candidate);
    if (selected) break;
  }
  return selected ? { ...selected, pkg, listed } : null;
});

export async function generateMetadata(
  props: PageProps<"/[lang]/packages/[name]">,
): Promise<Metadata> {
  const { lang, name } = await props.params;
  const version = firstSearchParam((await props.searchParams).version);
  try {
    normalizeNugetId(name);
    if (version) normalizeNugetVersion(version);
  } catch {
    // 不正なID/バージョンは Page 側でも同じ検証をして404にする。メタデータ生成で
    // エラーを投げると404ページ自体の出力まで壊れるため、ここでは空を返してよい。
    return {};
  }
  const detail = await getNugetDetail(name, version);
  if (!detail) return {};
  const title = detail.metadata.title || detail.pkg.name;
  const { t } = await getTranslation(lang);
  return publicPageMetadata({
    lang,
    path: `/packages/${encodeURIComponent(detail.pkg.name)}`,
    title: `${title} | Beutl SDK`,
    socialTitle: title,
    description:
      truncateForDescription(authoredNugetDescription(detail.metadata)) ||
      t("developer:nuget.metaDescription", { name: detail.pkg.name }),
  });
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/packages/[name]">) {
  const { lang, name } = await params;
  const version = firstSearchParam((await searchParams).version);
  try {
    normalizeNugetId(name);
    if (version) normalizeNugetVersion(version);
  } catch (error) {
    if (error instanceof InvalidNugetIdentityError) notFound();
    throw error;
  }
  const detail = await getNugetDetail(name, version);
  if (!detail) notFound();
  const { release, metadata: m, readme, pkg, listed } = detail;
  const { t } = await getTranslation(lang);
  const origin = (process.env.NUGET_PUBLIC_ORIGIN || NUGET_ORIGIN).replace(/\/$/u, "");
  const serviceIndex = `${origin}/v3/index.json`;
  const installVersion = normalizeNugetVersion(release.version);
  const snippets = [
    [t("developer:nuget.feed"), `dotnet nuget add source ${serviceIndex} --name Beutl`],
    [".NET CLI", `dotnet add package ${pkg.name} --version ${installVersion}`],
    ["Package Manager", `Install-Package ${pkg.name} -Version ${installVersion}`],
    ["PackageReference", `<PackageReference Include="${pkg.name}" Version="${installVersion}" />`],
  ];
  const description = authoredNugetDescription(m);
  const packagePath = `/${lang}/packages/${encodeURIComponent(pkg.name)}`;
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: m.title || pkg.name,
        url: absoluteUrl(packagePath),
        ...(description ? { description } : {}),
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Windows, macOS, Linux",
        softwareVersion: release.version,
        // <Authors> の無いプロジェクトでは、dotnet pack がアセンブリ名を入れる。
        ...(m.authors && m.authors !== pkg.name
          ? { author: { "@type": "Person", name: m.authors } }
          : {}),
        offers: {
          "@type": "Offer",
          url: absoluteUrl(packagePath),
          price: "0",
          priceCurrency: "USD",
        },
      },
      breadcrumbJsonLd([
        { name: "Beutl", path: `/${lang}` },
        { name: t("developer:nuget.title"), path: `/${lang}${SDK_LISTING_PATH}` },
        { name: pkg.name, path: packagePath },
      ]),
    ],
  };

  return (
    <main className="max-w-6xl mx-auto px-4 py-10 md:px-8 space-y-8">
      <JsonLd data={structuredData} />
      <Link
        href={`/${lang}/store?type=development`}
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t("developer:nuget.back")}
      </Link>
      <div className="flex flex-col md:flex-row justify-between gap-6">
        <div className="space-y-3 min-w-0">
          <div className="flex items-center gap-3">
            <PackageOpen className="size-7 shrink-0" />
            <h1 className="text-3xl font-bold break-all">{pkg.name}</h1>
          </div>
          <div className="flex gap-2 flex-wrap">
            <Badge>{release.version}</Badge>
            <Badge variant="outline">{t("developer:nuget.title")}</Badge>
            {!release.nugetListed && (
              <Badge variant="secondary">{t("developer:nuget.unlisted")}</Badge>
            )}
          </div>
          {m.title !== pkg.name && <p className="text-lg text-muted-foreground">{m.title}</p>}
        </div>
        <Button
          variant="outline"
          className="shrink-0"
          render={<a href={nugetPackageUrl(pkg.name, release.version, origin)} />}
        >
          <Download className="mr-2 size-4" />
          {t("developer:nuget.download")}
        </Button>
      </div>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_280px] gap-8">
        <div className="min-w-0 space-y-8">
          {description && <p className="leading-relaxed whitespace-pre-wrap">{description}</p>}
          <section className="rounded-xl border p-5 space-y-5">
            <h2 className="text-lg font-semibold">{t("developer:nuget.install")}</h2>
            {snippets.map(([label, code]) => (
              <div key={label} className="space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
                <pre className="rounded-md bg-muted p-3 text-xs leading-relaxed overflow-x-auto">
                  <code>{code}</code>
                </pre>
              </div>
            ))}
          </section>
          {readme && (
            <section className="space-y-4 min-w-0 overflow-hidden">
              <h2 className="text-xl font-semibold">{t("developer:nuget.readme")}</h2>
              <Markdown>{readme}</Markdown>
            </section>
          )}
          <section className="space-y-4">
            <h2 className="text-xl font-semibold">{t("developer:nuget.dependencies")}</h2>
            {!m.dependencyGroups.length && (
              <p className="text-sm text-muted-foreground">{t("developer:nuget.noDependencies")}</p>
            )}
            {m.dependencyGroups.map((group, i) => (
              <div className="rounded-lg border overflow-hidden" key={i}>
                <h3 className="bg-muted/40 px-4 py-3 text-sm font-medium">
                  {group.targetFramework || "Any"}
                </h3>
                {group.dependencies.length ? (
                  <ul className="divide-y">
                    {group.dependencies.map((d) => (
                      <li
                        key={d.id}
                        className="px-4 py-3 text-sm flex flex-wrap justify-between gap-2"
                      >
                        <Link
                          className="underline underline-offset-4 break-all"
                          href={`/${lang}/store?type=development&query=${encodeURIComponent(d.id)}`}
                        >
                          {d.id}
                        </Link>
                        <code className="text-muted-foreground">{d.range}</code>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-4 py-3 text-sm text-muted-foreground">
                    {t("developer:nuget.noDependencies")}
                  </p>
                )}
              </div>
            ))}
          </section>
          {m.releaseNotes && (
            <section className="space-y-4">
              <h2 className="text-xl font-semibold">{t("developer:release.description")}</h2>
              <Markdown>{m.releaseNotes}</Markdown>
            </section>
          )}
        </div>
        <aside className="space-y-6 min-w-0">
          <section className="rounded-xl border p-5 space-y-4">
            <h2 className="font-semibold">{t("developer:nuget.details")}</h2>
            <dl className="space-y-4 text-sm">
              {[
                [t("developer:nuget.authors"), m.authors],
                [t("developer:nuget.published"), release.createdAt.toLocaleDateString(lang)],
                [t("developer:nuget.downloads"), Number(release.downloads).toLocaleString(lang)],
                [t("developer:nuget.license"), m.license],
              ]
                .filter(([, v]) => v)
                .map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-muted-foreground text-xs mb-1">{label}</dt>
                    <dd className="break-words">{value}</dd>
                  </div>
                ))}
            </dl>
            {[
              [t("developer:nuget.project"), m.projectUrl],
              [t("developer:nuget.repository"), m.repository.url],
              [t("developer:nuget.license"), m.licenseUrl],
            ].map(
              ([label, url]) =>
                safeUrl(url) && (
                  <a
                    key={label}
                    href={url}
                    rel="noreferrer"
                    className="text-sm flex items-center gap-2 underline underline-offset-4"
                  >
                    {label}
                    <ExternalLink className="size-3" />
                  </a>
                ),
            )}
            <div className="flex gap-1.5 flex-wrap">
              {m.tags.map((tag) => (
                <Badge variant="secondary" key={tag} className="break-all">
                  {tag}
                </Badge>
              ))}
            </div>
          </section>
          <section className="rounded-xl border p-5 space-y-3">
            <h2 className="font-semibold">
              {t("developer:nuget.versions")}{" "}
              <span className="text-muted-foreground font-normal">({listed.length})</span>
            </h2>
            <ul className="space-y-1 max-h-96 overflow-y-auto">
              {listed.map((r) => (
                <li key={r.id}>
                  <Link
                    href={`/${lang}/packages/${encodeURIComponent(pkg.name)}?version=${encodeURIComponent(r.version)}`}
                    aria-current={r.id === release.id ? "page" : undefined}
                    className={`flex justify-between rounded-md px-3 py-2 text-sm gap-2 ${r.id === release.id ? "bg-secondary font-medium" : "hover:bg-muted"}`}
                  >
                    <span className="break-all">{r.version}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </main>
  );
}
