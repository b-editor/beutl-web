import "server-only";
import { cache } from "react";
import {
  findNugetPackage,
  findNugetPackageVersions,
  findNugetVersion,
  sortNugetReleases,
  tryReleaseMetadata,
} from "@beutl/api/nuget/catalog";
import { authoredNugetDescription } from "@beutl/core";
import type { Translator } from "@beutl/i18n";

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

export type SdkPackage = NonNullable<Awaited<ReturnType<typeof getSdkPackage>>>;

// generateMetadata と Page で共有する。バージョン未指定なら公開中の最新版。
export const getSdkPackage = cache(async (name: string, version?: string) => {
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

/** ページのメタデータと OGP 画像に載せる題名と説明。 */
export function sdkPackageSummary(detail: SdkPackage, t: Translator) {
  return {
    title: detail.metadata.title || detail.pkg.name,
    description:
      truncateForDescription(authoredNugetDescription(detail.metadata)) ||
      t("developer:nuget.metaDescription", { name: detail.pkg.name }),
  };
}
