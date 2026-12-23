import "server-only";

import {
  STORAGE_TIER_IDS,
  activeSubscriptionTierOf,
  effectiveSubscriptionEnd,
  isStorageTierId,
  type StorageTierId,
} from "@beutl/core";
import {
  findCustomerByUserId,
  findPackagesForBillingHistory,
  getDb,
  getSubscription,
  getUserPaymentHistory,
  resolveStorageQuota,
} from "@beutl/db";
import {
  getSubscriptionPresentation,
  type SubscriptionStatusPresentation,
} from "@/lib/subscription-presentation";
import { retrieveBillingDocuments, type BillingDocuments } from "@/lib/stripe/billing-documents";
import { createStripe } from "@/lib/stripe/config";
import {
  describeConfiguredSubscriptionPrices,
  type SubscriptionPriceDescription,
} from "@/lib/stripe/subscription-billing";
import { subscriptionPlanConfig } from "@/lib/stripe/subscription-plans";

// granted は管理者の付与。請求も Stripe での管理も無い。
export type BillingSubscriptionStatus = SubscriptionStatusPresentation | "granted";

export type BillingSubscriptionEntry = {
  // 契約しているティア。今その権利が効いているか (past_due や返金の保留) は
  // 問わない。実際に使える容量は storageQuota が別に返す。
  tier: StorageTierId | null;
  status: BillingSubscriptionStatus;
  // 表示すべきでないときは null。付与 (granted) では付与の終了で、null は無期限。
  currentPeriodEnd: string | null;
  showCancellationNotice: boolean;
};

// 月額。null は価格を取得できなかったティア (env 未設定や Stripe 不達)。
export type StorageTierPrices = Record<StorageTierId, SubscriptionPriceDescription | null>;

// A tier change is charged right away without a Checkout page, so the page
// must be able to show what each tier costs before offering the change.
async function retrieveStorageTierPrices(): Promise<StorageTierPrices> {
  const described = await describeConfiguredSubscriptionPrices(
    subscriptionPlanConfig("storage"),
    createStripe(),
  );
  return Object.fromEntries(
    STORAGE_TIER_IDS.map((tier) => [tier, described.get(tier) ?? null]),
  ) as StorageTierPrices;
}

const NO_BILLING_DOCUMENTS: BillingDocuments = {
  subscriptionPayments: [],
  documentByPaymentIntentId: new Map(),
};

// サブスクリプションの支払いと書類のリンクは Stripe にしかない。読めなかったときは
// DB だけで組める分の履歴を出し、欠けていることを呼び出し側に知らせる。
async function retrieveBillingDocumentsIfReachable({
  stripeCustomerId,
  userId,
}: {
  stripeCustomerId: string | null;
  userId: string;
}): Promise<{ documents: BillingDocuments; unavailable: boolean }> {
  if (!stripeCustomerId) {
    return { documents: NO_BILLING_DOCUMENTS, unavailable: false };
  }
  try {
    const documents = await retrieveBillingDocuments({
      stripe: createStripe(),
      customerId: stripeCustomerId,
      userId,
    });
    return { documents, unavailable: false };
  } catch (error) {
    console.error("Could not read the billing documents from Stripe", error);
    return { documents: NO_BILLING_DOCUMENTS, unavailable: true };
  }
}

type StoredSubscription = NonNullable<Awaited<ReturnType<typeof getSubscription>>>;

// Stripe の契約の見え方。管理するものが無い契約 (解約済みなど) は null。権利の
// 有無もこの契約だけで決める (付与の分を足すと、支払いに失敗した契約が有効に
// 見える)。
function stripeSubscriptionEntry(
  subscription: StoredSubscription | null,
): BillingSubscriptionEntry | null {
  if (!subscription) return null;
  const end = effectiveSubscriptionEnd(subscription);
  const presentation = getSubscriptionPresentation({
    entitled: activeSubscriptionTierOf(subscription, "storage") !== null,
    subscriptionStatus: subscription.status,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    currentPeriodEnd: end ? end.toISOString() : null,
  });
  if (!presentation.canManageSubscription) return null;
  return {
    tier: isStorageTierId(subscription.tier) ? subscription.tier : null,
    status: presentation.status,
    currentPeriodEnd: presentation.showCurrentPeriodEnd && end ? end.toISOString() : null,
    showCancellationNotice: presentation.showCancellationNotice,
  };
}

export async function retrieveBillingPage(userId: string) {
  // Explicitly share the render-scoped PrismaClient across all billing reads.
  const prisma = await getDb();
  const [customer, payments, storageQuota] = await Promise.all([
    findCustomerByUserId({ userId, prisma }),
    getUserPaymentHistory({ userId, prisma }),
    resolveStorageQuota({ userId, prisma }),
  ]);
  const entitled = storageQuota.subscription;
  const [packagesById, billingDocuments, storageTierPrices, stripeSubscription] = await Promise.all(
    [
      findPackagesForBillingHistory({
        packageIds: payments.map((payment) => payment.packageId),
        prisma,
      }),
      retrieveBillingDocumentsIfReachable({
        stripeCustomerId: customer?.stripeId ?? null,
        userId,
      }),
      retrieveStorageTierPrices(),
      // 付与が権利を与えていても、Stripe の契約が残っていることがある (付与の後に
      // 古い画面から加入し、その支払いに失敗したなど)。直すべき契約を付与で隠さない
      // よう、付与が効いているときだけその陰の Stripe の契約を読む。
      entitled?.source === "grant"
        ? getSubscription({ userId, planId: "storage", prisma })
        : entitled,
    ],
  );

  // 管理の要る Stripe の契約があればそれを出し (支払いの確認や解約ができるように)、
  // 無ければ付与を出す。どちらも無ければ null で、加入の案内を出す。
  const subscription: BillingSubscriptionEntry | null =
    stripeSubscriptionEntry(stripeSubscription) ??
    (entitled?.source === "grant"
      ? {
          tier: isStorageTierId(entitled.tier) ? entitled.tier : null,
          status: "granted",
          currentPeriodEnd: entitled.grant.endsAt?.toISOString() ?? null,
          showCancellationNotice: false,
        }
      : null);

  return {
    subscription,
    storageQuota: {
      tier: storageQuota.tier,
      quotaBytes: storageQuota.quotaBytes,
    },
    storageTierPrices,
    // 支払い方法がまだ 1 つも無いことの目安。顧客が無ければ確実に無い。
    hasStripeCustomer: customer !== null,
    payments,
    packagesById,
    subscriptionPayments: billingDocuments.documents.subscriptionPayments,
    documentByPaymentIntentId: billingDocuments.documents.documentByPaymentIntentId,
    billingDocumentsUnavailable: billingDocuments.unavailable,
  };
}
