import "server-only";

import { countFilesByUserId, getDb, resolveStorageQuota, sumFileSizeByUserId } from "@beutl/db";
import { getEntitlementSummary } from "@beutl/api/ai/entitlements";
import { retrievePackages } from "./library/actions";

// 概要に出すライブラリのパッケージ数。これを超える分は一覧ページで見てもらう。
const LIBRARY_PREVIEW_COUNT = 6;

export async function retrieveDashboardOverview(userId: string, lang: string) {
  // Explicitly share the render-scoped PrismaClient across all overview reads.
  const prisma = await getDb();
  const [libraryPackages, storageUsedBytes, storageFileCount, storageQuota, entitlements] =
    await Promise.all([
      retrievePackages(userId, lang, { prisma, take: LIBRARY_PREVIEW_COUNT }),
      sumFileSizeByUserId({ userId, prisma }),
      // Uploads are refused on the file limit as well as the byte quota, so the
      // overview's warning has to see both.
      countFilesByUserId({ userId, prisma }),
      // 主キー 1 読み。読めなければ無料枠に落とすのではなくページごと失敗させる
      // (有料の人を超過扱いで描くほうが悪い)。
      resolveStorageQuota({ userId, prisma }),
      // 概要ページはストレージ・ライブラリ・AI の 3 つを並べただけの画面で、
      // どれか 1 つが読めなくても残りは出せる。AI の残高だけのために
      // ページ全体を 500 にしない。
      getEntitlementSummary(userId, { prisma }).catch((error) => {
        console.error("Failed to read AI entitlements for the dashboard", error);
        return null;
      }),
    ]);

  return { libraryPackages, storageUsedBytes, storageFileCount, storageQuota, entitlements };
}
