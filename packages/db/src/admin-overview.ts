import { getDb } from "./provider";
import { profileDisplayName } from "@beutl/core";
import type { PrismaTransaction } from "./transaction";

// 管理者の対応待ちになっている行の件数。ダッシュボードで各キューを開かずに
// 滞留を把握するためのもので、各一覧ページの条件と揃えている。
export async function countAdminInterventions({
  prisma,
}: {
  prisma?: PrismaTransaction;
} = {}) {
  const db = prisma ?? (await getDb());
  const [packagePaymentRefund, storageMultipart, storageUpload] = await Promise.all([
    db.packagePaymentRefundAttempt.count({ where: { status: "intervention" } }),
    db.storageMultipartCleanup.count({ where: { status: "intervention" } }),
    db.storageUpload.count({
      where: { completionState: { in: ["intervention", "unknown"] } },
    }),
  ]);
  return { packagePaymentRefund, storageMultipart, storageUpload };
}

// Stripe の status が active で、期間末がまだ来ていない契約をプランごとに数える。
// hold や cancelAt による権利の停止は含めていないため、権利判定の件数とは一致しない。
export async function countActiveSubscriptionsByPlan({
  now = new Date(),
  prisma,
}: {
  now?: Date;
  prisma?: PrismaTransaction;
} = {}) {
  const db = prisma ?? (await getDb());
  const rows = await db.subscription.groupBy({
    by: ["planId"],
    where: { status: "active", currentPeriodEnd: { gt: now } },
    _count: { _all: true },
  });
  return Object.fromEntries(rows.map((row) => [row.planId, row._count._all])) as Record<
    string,
    number
  >;
}

export async function listSubscriptionsForAdmin({
  planId,
  status,
  currentOnly = false,
  now = new Date(),
  page,
  pageSize,
  prisma,
}: {
  planId?: string;
  status?: string;
  // countActiveSubscriptionsByPlan と同じく、期間末を過ぎた行を除く。
  currentOnly?: boolean;
  now?: Date;
  page: number;
  pageSize: number;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const where = {
    planId,
    status,
    ...(currentOnly ? { currentPeriodEnd: { gt: now } } : {}),
  };
  const [items, total] = await Promise.all([
    db.subscription.findMany({
      where,
      select: {
        userId: true,
        planId: true,
        tier: true,
        status: true,
        stripeSubscriptionId: true,
        currentPeriodEnd: true,
        cancelAtPeriodEnd: true,
        cancelAt: true,
        updatedAt: true,
        user: {
          select: {
            email: true,
            Profile: { select: { displayName: true, userName: true } },
          },
        },
      },
      // 同時刻の行でページ境界が揺れないよう、主キーで順序を確定させる。
      orderBy: [{ updatedAt: "desc" }, { userId: "asc" }, { planId: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.subscription.count({ where }),
  ]);
  return {
    items: items.map((row) => ({
      ...row,
      user: { ...row.user, name: profileDisplayName(row.user.Profile) },
    })),
    total,
  };
}

type ActiveSubscriptionCounts = {
  total: number;
  // ティアごとの内訳。ティアの無いプランでは空。
  byTier: Record<string, number>;
};

// 今この瞬間に権利を与えている契約の数。isActiveSubscription と同じ規則で、
// 返金・異議の hold が効いている契約と、削除が認可された口座は除く。
export async function countActiveSubscriptions({
  now,
  planId,
  prisma,
}: {
  now: Date;
  planId: string;
  prisma?: PrismaTransaction;
}): Promise<ActiveSubscriptionCounts> {
  const db = prisma ?? (await getDb());
  const activeWhere = {
    status: "active",
    planId,
    // A row with no offer was never matched to a Price and is granted
    // nothing, the same way isActiveSubscription reads it.
    billingOfferId: {
      not: null,
    },
    currentPeriodEnd: {
      gt: now,
    },
    // A subscription cancelled mid-period stops being entitled at cancelAt,
    // not at the end of the period it was paid through.
    OR: [{ cancelAt: null }, { cancelAt: { gt: now } }],
  };
  // The counts stay in the database; only the exclusions (holds and deletion
  // intents, both rare) are loaded, each with the plan's row of its user so
  // the identity and overlap checks below can run without a second query.
  const [grouped, activeHolds, deletionIntents] = await Promise.all([
    db.subscription.groupBy({
      by: ["tier"],
      where: activeWhere,
      _count: { _all: true },
    }),
    db.subscriptionEntitlementHold.findMany({
      where: {
        active: true,
        user: { subscriptions: { some: activeWhere } },
      },
      select: {
        userId: true,
        stripeSubscriptionId: true,
        billingPeriodStart: true,
        billingPeriodEnd: true,
        user: {
          select: {
            subscriptions: {
              where: { planId },
              select: {
                stripeSubscriptionId: true,
                tier: true,
                currentPeriodStart: true,
                currentPeriodEnd: true,
              },
            },
          },
        },
      },
    }),
    db.accountDeletionIntent.findMany({
      where: {
        expiresAt: { gt: now },
        user: { subscriptions: { some: activeWhere } },
      },
      select: {
        userId: true,
        user: {
          select: {
            subscriptions: { where: { planId }, select: { tier: true } },
          },
        },
      },
    }),
  ]);

  const byTier: Record<string, number> = {};
  let total = 0;
  for (const group of grouped) {
    const count = group._count._all;
    total += count;
    if (group.tier !== null) {
      byTier[group.tier] = (byTier[group.tier] ?? 0) + count;
    }
  }

  // Holds remain as audit records after a period or subscription replacement.
  // Mirror getSubscription's identity and overlap checks so only a hold that
  // currently denies the entitlement is removed from the count.
  const ineligible = new Map<string, string | null>();
  for (const hold of activeHolds) {
    const subscription = hold.user.subscriptions[0];
    if (!subscription || hold.stripeSubscriptionId !== subscription.stripeSubscriptionId) {
      continue;
    }
    if (
      subscription.currentPeriodStart !== null &&
      subscription.currentPeriodEnd !== null &&
      (hold.billingPeriodStart === null ||
        hold.billingPeriodEnd === null ||
        hold.billingPeriodStart >= subscription.currentPeriodEnd ||
        hold.billingPeriodEnd <= subscription.currentPeriodStart)
    ) {
      continue;
    }
    ineligible.set(hold.userId, subscription.tier);
  }
  for (const intent of deletionIntents) {
    ineligible.set(intent.userId, intent.user.subscriptions[0]?.tier ?? null);
  }
  for (const tier of ineligible.values()) {
    total -= 1;
    if (tier !== null && byTier[tier] !== undefined) {
      byTier[tier] -= 1;
      if (byTier[tier] === 0) delete byTier[tier];
    }
  }
  return { total, byTier };
}
