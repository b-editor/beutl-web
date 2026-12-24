import "server-only";
import { contentPath } from "@/lib/content-url";
import { guessCurrency } from "@/lib/currency";
import { retrievePublishedPackagesByUserName } from "@beutl/db";
import { getProfileDisplayNameByUserName } from "@beutl/db";
import { localizedDisplayName, localizedShortDescription, selectPricing } from "@beutl/core";

type ListedPackage = {
  id: string;
  name: string;
  displayName?: string;
  shortDescription: string;
  userName?: string;
  iconFileUrl?: string;
  tags: string[];
  price?: {
    price: number;
    currency: string;
  };
};

/** 公開中のパッケージが無い公開者 (存在しない名前を含む) は null。 */
export async function retrievePublisher(
  name: string,
  lang: string,
): Promise<{ items: ListedPackage[]; userName: string; displayName: string } | null> {
  const currency = await guessCurrency();
  const [profile, packages] = await Promise.all([
    getProfileDisplayNameByUserName({ userName: name }),
    retrievePublishedPackagesByUserName({ userName: name, currency, lang }),
  ]);
  // 名前は大文字と小文字を区別せずに引けるので、登録されている綴りを返す。
  const userName = packages[0]?.user.Profile?.userName;
  if (!userName) return null;

  return {
    items: packages.map((pkg) => {
      const url = pkg.iconFile && contentPath(pkg.iconFile.id);

      return {
        id: pkg.id,
        name: pkg.name,
        displayName: localizedDisplayName(pkg, lang) || undefined,
        shortDescription: localizedShortDescription(pkg, lang),
        userName: pkg.user.Profile?.userName || undefined,
        iconFileUrl: url || undefined,
        tags: pkg.tags,
        price: selectPricing(pkg.packagePricing, currency),
      };
    }),
    userName,
    displayName: profile?.displayName || userName,
  };
}
