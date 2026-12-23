import type { StorageTierId } from "@beutl/core";

// i18next 27 の t() は「キーだけ」と「キー + 補間値」を別々の呼び出し方として
// 型付けしており、補間値を省略可能な 1 つのシグネチャには代入できない。
type Translate = {
  (key: string): string;
  (key: string, options: Record<string, unknown>): string;
};

// 「Beutl Storage: 100 GB」。ティアが分からなければ製品名だけを出す。
export function formatStoragePlanLabel(t: Translate, tier: StorageTierId | null): string {
  const product = t("account:billing.storageProductName");
  if (!tier) return product;
  return t("account:billing.productTier", {
    product,
    tier: t(`account:billing.storageTier.${tier}`),
  });
}
