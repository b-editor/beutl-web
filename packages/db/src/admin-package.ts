import { reservePublishedReleaseIdentity } from "./release";
import { refreshNugetPackageMetadata } from "./nuget-package";
import { startRetryableTransaction } from "./transaction";
import { getDb } from "./provider";
import { profileDisplayName } from "@beutl/core";
import type { PrismaTransaction } from "./transaction";

// 詳細画面で 1 ページに並べるリリースの件数。
export const ADMIN_PACKAGE_RELEASE_PAGE_SIZE = 50;

// 管理画面のパッケージ一覧。公開状態で絞り込み、パッケージ名・表示名・所有者の
// メールアドレスで検索する。
export async function listPackagesForAdmin({
  query,
  published,
  ownerId,
  page,
  pageSize,
  prisma,
}: {
  query?: string;
  published?: boolean;
  ownerId?: string;
  page: number;
  pageSize: number;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const mode = "insensitive" as const;
  const where = {
    published,
    userId: ownerId,
    ...(query && query.length > 0
      ? {
          OR: [
            { name: { contains: query, mode } },
            { displayName: { contains: query, mode } },
            { user: { email: { contains: query, mode } } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    db.package.findMany({
      where,
      select: {
        id: true,
        name: true,
        displayName: true,
        published: true,
        createdAt: true,
        updatedAt: true,
        user: {
          select: {
            id: true,
            email: true,
            Profile: { select: { displayName: true, userName: true } },
          },
        },
        _count: { select: { Release: true, UserPackage: true } },
      },
      // createdAt だけではページ境界で同時刻の行が重複・欠落するため id で確定させる。
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.package.count({ where }),
  ]);
  return {
    items: items.map((pkg) => ({
      ...pkg,
      user: { ...pkg.user, name: profileDisplayName(pkg.user.Profile) },
    })),
    total,
  };
}

// どのリリースも公開状態を変えられるよう、リリースはページ単位で取得する。
// 総数は _count.Release で返す。
export async function getPackageDetailForAdmin({
  packageId,
  releasePage = 1,
  prisma,
}: {
  packageId: string;
  releasePage?: number;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const pkg = await db.package.findUnique({
    where: { id: packageId },
    select: {
      id: true,
      name: true,
      displayName: true,
      shortDescription: true,
      description: true,
      webSite: true,
      tags: true,
      published: true,
      interval: true,
      createdAt: true,
      updatedAt: true,
      user: {
        select: {
          id: true,
          email: true,
          Profile: { select: { displayName: true, userName: true } },
        },
      },
      packagePricing: {
        select: { id: true, currency: true, price: true, fallback: true },
        orderBy: { currency: "asc" },
      },
      Release: {
        select: {
          id: true,
          version: true,
          targetVersion: true,
          title: true,
          published: true,
          createdAt: true,
          file: { select: { name: true, size: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (releasePage - 1) * ADMIN_PACKAGE_RELEASE_PAGE_SIZE,
        take: ADMIN_PACKAGE_RELEASE_PAGE_SIZE,
      },
      _count: { select: { UserPackage: true, Release: true } },
    },
  });
  return pkg ? { ...pkg, user: { ...pkg.user, name: profileDisplayName(pkg.user.Profile) } } : null;
}

// 公開状態を目的の値へ揃える。changed は実際に書き換えたかどうかで、既にその状態
// だった場合に監査ログへ「変更した」と残さないために使う。行が無ければ null。
export async function setPackagePublishedByAdmin({
  packageId,
  published,
  prisma,
}: {
  packageId: string;
  published: boolean;
  prisma?: PrismaTransaction;
}): Promise<{ name: string; changed: boolean } | null> {
  const db = prisma ?? (await getDb());
  const updated = await db.package.updateMany({
    where: { id: packageId, published: !published },
    data: { published },
  });
  const pkg = await db.package.findUnique({
    where: { id: packageId },
    select: { name: true },
  });
  return pkg ? { name: pkg.name, changed: updated.count === 1 } : null;
}

export async function setReleasePublishedByAdmin({
  releaseId,
  published,
  prisma,
}: {
  releaseId: string;
  published: boolean;
  prisma?: PrismaTransaction;
}): Promise<{
  packageId: string;
  version: string;
  changed: boolean;
  missingFile: boolean;
  requiresUpload?: boolean;
} | null> {
  const run = async (db: PrismaTransaction) => {
    const release = await db.release.findUnique({
      where: { id: releaseId },
      select: {
        id: true,
        packageId: true,
        version: true,
        published: true,
        artifactLocked: true,
        nugetMetadata: true,
        fileId: true,
        package: { select: { audience: true } },
      },
    });
    if (!release) return null;
    const missingFile = published && release.fileId === null;
    // Migrated drafts were not validated by the backfill. Moderation cannot
    // reserve or lock their artifacts until an upload has indexed the nuspec.
    if (
      published &&
      !missingFile &&
      !release.published &&
      !release.artifactLocked &&
      !release.nugetMetadata
    ) {
      return {
        packageId: release.packageId,
        version: release.version,
        changed: false,
        missingFile: false,
        requiresUpload: true,
      };
    }
    const changed = !missingFile && release.published !== published;
    if (!missingFile && published) await reservePublishedReleaseIdentity(db, release);
    if (changed) {
      await db.release.update({
        where: { id: releaseId },
        data: { published, ...(published ? { artifactLocked: true } : {}) },
      });
      await refreshNugetPackageMetadata(db, {
        id: release.packageId,
        audience: release.package.audience,
      });
    }
    return { packageId: release.packageId, version: release.version, changed, missingFile };
  };
  return prisma ? run(prisma) : startRetryableTransaction(run);
}
