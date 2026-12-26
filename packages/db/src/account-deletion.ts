import { ConfirmationTokenPurpose } from "@prisma/client";
import { getDb } from "./provider";
import { startRetryableTransaction, type PrismaTransaction } from "./transaction";
import { scheduleStripeCheckoutCleanup } from "./stripe-checkout-cleanup";

const intentSelect = {
  identifier: true,
  tokenHash: true,
  userId: true,
  stripeCustomerId: true,
  authorizedAt: true,
  expiresAt: true,
} as const;

export const ACCOUNT_DELETION_INTENT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

type AuthorizeAccountDeletionIntentResult =
  | {
      status: "authorized";
      resumed: boolean;
      intent: {
        identifier: string;
        tokenHash: string;
        userId: string;
        stripeCustomerId: string | null;
        authorizedAt: Date;
        expiresAt: Date;
      };
    }
  | { status: "invalid" | "expired" };

export async function prepareAccountDeletionOutboxes({
  userId,
  now = new Date(),
  prisma,
}: {
  userId: string;
  now?: Date;
  prisma: PrismaTransaction;
}): Promise<{
  unboundCheckoutRecoveries: number;
  customerProvisioningRecoveries: number;
}> {
  const customer = await prisma.customer.findUnique({
    where: { userId },
    select: { stripeId: true },
  });
  // Every plan's bound Session gets a cleanup row; the cleanup kind names the
  // plan so the worker validates the Session against the right offer kind.
  const subscriptionAttempts = await prisma.subscriptionCheckoutAttempt.findMany({
    where: { userId },
    select: { planId: true, stripeCheckoutSessionId: true, billingOfferId: true, customerId: true },
  });
  for (const attempt of subscriptionAttempts) {
    const customerId = customer?.stripeId ?? attempt.customerId;
    if (customerId && attempt.stripeCheckoutSessionId) {
      await scheduleStripeCheckoutCleanup({
        sessionId: attempt.stripeCheckoutSessionId,
        userId,
        kind: attempt.planId,
        customerId,
        billingOfferId: attempt.billingOfferId,
        now,
        prisma,
      });
    }
  }
  {
    const packageAttempts = await prisma.packageCheckoutAttempt.findMany({
      where: { userId, stripeCheckoutSessionId: { not: null } },
      select: {
        stripeCheckoutSessionId: true,
        packageId: true,
        customerId: true,
        createdAt: true,
      },
    });
    // The payment history is deleted together with the user, before the cleanup worker runs.
    // This is the last place that can tell a delivered purchase from a payment that raced the
    // deletion, and only the latter needs a cleanup, which refunds it.
    const delivered = new Set<string>();
    if (packageAttempts.length > 0) {
      const purchases = await prisma.userPaymentHistory.findMany({
        where: {
          userId,
          packageId: { in: packageAttempts.map((attempt) => attempt.packageId) },
          fulfillmentValidated: true,
        },
        select: { packageId: true, createdAt: true },
      });
      // Buying again after a refund starts a new attempt, so an older purchase says nothing
      // about it. A revoked purchase still counts: a partial refund must not become a full one.
      for (const { packageId, createdAt } of packageAttempts)
        if (purchases.some((p) => p.packageId === packageId && p.createdAt >= createdAt))
          delivered.add(packageId);
    }
    if (delivered.size > 0) {
      await prisma.packageCheckoutAttempt.deleteMany({
        where: {
          userId,
          packageId: { in: [...delivered] },
          stripeCheckoutSessionId: { not: null },
        },
      });
    }
    for (const attempt of packageAttempts) {
      if (!attempt.stripeCheckoutSessionId || delivered.has(attempt.packageId)) continue;
      await scheduleStripeCheckoutCleanup({
        sessionId: attempt.stripeCheckoutSessionId,
        userId,
        kind: "package",
        customerId: attempt.customerId,
        packageId: attempt.packageId,
        now,
        prisma,
      });
    }
    const ownedPackages = await prisma.package.findMany({
      where: { userId },
      select: { id: true },
    });
    const sellerAttempts =
      ownedPackages.length > 0
        ? await prisma.packageCheckoutAttempt.findMany({
            where: { packageId: { in: ownedPackages.map((pkg) => pkg.id) } },
            select: {
              stripeCheckoutSessionId: true,
              packageId: true,
              customerId: true,
              userId: true,
              paramsJson: true,
            },
          })
        : [];
    for (const attempt of sellerAttempts) {
      if (!attempt.customerId || !attempt.paramsJson) {
        throw new Error(
          `Package checkout ${attempt.packageId} is missing a durable Customer identity`,
        );
      }
      if (!attempt.stripeCheckoutSessionId) continue;
      await scheduleStripeCheckoutCleanup({
        sessionId: attempt.stripeCheckoutSessionId,
        userId: attempt.userId,
        kind: "package",
        customerId: attempt.customerId,
        packageId: attempt.packageId,
        now,
        prisma,
      });
    }
  }
  // Expiry revokes redirect eligibility while deliberately retaining the bound
  // Stripe Session ID. The remote deletion saga still needs that handle to
  // expire the Session or durably compensate it if Checkout won the race.
  await prisma.subscriptionCheckoutAttempt.updateMany({
    where: { userId },
    data: { expiresAt: now, accountDeletionAt: now },
  });
  {
    await prisma.packageCheckoutAttempt.updateMany({
      where: { userId },
      data: { accountDeletionAt: now },
    });
    {
      const ownedPackages = await prisma.package.findMany({
        where: { userId },
        select: { id: true },
      });
      if (ownedPackages.length > 0) {
        await prisma.packageCheckoutAttempt.updateMany({
          where: { packageId: { in: ownedPackages.map((pkg) => pkg.id) } },
          data: { accountDeletionAt: now },
        });
      }
    }
  }
  await prisma.stripeCustomerProvisioning.updateMany({
    where: {
      userId,
      status: { in: ["pending", "mapping", "cleanup_required"] },
    },
    data: {
      status: "cleanup_required",
      notBefore: now,
      leaseToken: null,
      leaseExpiresAt: null,
    },
  });
  // An intervention is an operator fence, not another retry state. Account
  // deletion must keep the user and its ownership evidence alive without
  // resetting that circuit breaker. Pending states are scheduled above;
  // intervention remains visible here until an audited operator action.
  const customerProvisioningRecoveries = await prisma.stripeCustomerProvisioning.count({
    where: {
      userId,
      status: { in: ["pending", "mapping", "cleanup_required", "intervention"] },
    },
  });
  const unboundCheckoutRecoveries = await countUnboundAccountDeletionCheckoutAttempts({
    userId,
    prisma,
  });
  return {
    unboundCheckoutRecoveries,
    customerProvisioningRecoveries,
  };
}

export async function authorizeAccountDeletionIntent({
  identifier,
  tokenHash,
  now = new Date(),
}: {
  identifier: string;
  tokenHash: string;
  now?: Date;
}): Promise<AuthorizeAccountDeletionIntentResult> {
  return await startRetryableTransaction(async (prisma) => {
    const existing = await prisma.accountDeletionIntent.findUnique({
      where: {
        identifier_tokenHash: { identifier, tokenHash },
      },
      select: intentSelect,
    });
    if (existing) {
      if (existing.expiresAt.getTime() <= now.getTime()) {
        return { status: "expired" };
      }
      const user = await prisma.user.findUnique({
        where: { id: existing.userId },
        select: { email: true },
      });
      // The same link resumes a deletion, so it ends with the mailbox too.
      if (user?.email !== identifier) return { status: "invalid" };
      await prepareAccountDeletionOutboxes({
        prisma,
        userId: existing.userId,
        now,
      });
      return { status: "authorized", resumed: true, intent: existing };
    }

    const token = await prisma.confirmationToken.findUnique({
      where: {
        identifier_token: { identifier, token: tokenHash },
      },
      select: {
        expires: true,
        purpose: true,
        userId: true,
        user: { select: { email: true } },
      },
    });
    if (
      !token ||
      token.purpose !== ConfirmationTokenPurpose.ACCOUNT_DELETE ||
      // The link was sent to a mailbox that the account has since left.
      token.user.email !== identifier
    ) {
      return { status: "invalid" };
    }
    if (token.expires.getTime() <= now.getTime()) {
      return { status: "expired" };
    }

    const consumed = await prisma.confirmationToken.deleteMany({
      where: {
        identifier,
        token: tokenHash,
        userId: token.userId,
        purpose: ConfirmationTokenPurpose.ACCOUNT_DELETE,
        expires: { gt: now },
      },
    });
    if (consumed.count !== 1) {
      return { status: "invalid" };
    }

    const customer = await prisma.customer.findUnique({
      where: { userId: token.userId },
      select: { stripeId: true },
    });
    const intent = await prisma.accountDeletionIntent.create({
      data: {
        identifier,
        tokenHash,
        userId: token.userId,
        stripeCustomerId: customer?.stripeId ?? null,
        authorizedAt: now,
        expiresAt: new Date(now.getTime() + ACCOUNT_DELETION_INTENT_LIFETIME_MS),
      },
      select: intentSelect,
    });
    await prepareAccountDeletionOutboxes({ prisma, userId: token.userId, now });
    return { status: "authorized", resumed: false, intent };
  });
}

export async function findAccountDeletionIntent({
  identifier,
  tokenHash,
  prisma,
}: {
  identifier: string;
  tokenHash: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return await db.accountDeletionIntent.findUnique({
    where: {
      identifier_tokenHash: { identifier, tokenHash },
    },
    select: intentSelect,
  });
}

export async function findAccountDeletionIntentByUserId({
  userId,
  now = new Date(),
  prisma,
}: {
  userId: string;
  now?: Date;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return await db.accountDeletionIntent.findFirst({
    where: { userId, expiresAt: { gt: now } },
    select: intentSelect,
  });
}

type AccountDeletionBillingBlockerCategory =
  | "subscriptionCheckout"
  | "buyerPackageCheckout"
  | "sellerPackageCheckout";

type AccountDeletionBillingBlockers = Readonly<
  Record<AccountDeletionBillingBlockerCategory, number>
>;

export async function inspectAccountDeletionBillingBlockers({
  userId,
  prisma,
}: {
  userId: string;
  prisma?: PrismaTransaction;
}): Promise<AccountDeletionBillingBlockers> {
  const db = prisma ?? (await getDb());
  const ownedPackages = await db.package.findMany({ where: { userId }, select: { id: true } });
  const [subscriptionCheckout, buyerPackageCheckout, sellerPackageCheckout] = await Promise.all([
    db.subscriptionCheckoutAttempt.count({
      where: {
        userId,
        accountDeletionAt: { not: null },
        stripeCheckoutSessionId: null,
        recoveryCompletedAt: null,
      },
    }),
    db.packageCheckoutAttempt.count({
      where: {
        userId,
        accountDeletionAt: { not: null },
        stripeCheckoutSessionId: null,
        status: { in: ["open", "recovering", "intervention"] },
      },
    }),
    db.packageCheckoutAttempt.count({
      where: {
        packageId: { in: ownedPackages.map((pkg) => pkg.id) },
        accountDeletionAt: { not: null },
        stripeCheckoutSessionId: null,
        status: { in: ["open", "recovering", "intervention"] },
      },
    }),
  ]);
  return { subscriptionCheckout, buyerPackageCheckout, sellerPackageCheckout };
}

export async function countUnboundAccountDeletionCheckoutAttempts({
  userId,
  prisma,
}: {
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const blockers = await inspectAccountDeletionBillingBlockers({ userId, prisma });
  return Object.values(blockers).reduce((total, count) => total + count, 0);
}

export async function countActiveStripeCustomerProvisioning({
  userId,
  prisma,
}: {
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return await db.stripeCustomerProvisioning.count({
    where: {
      userId,
      status: { in: ["pending", "mapping", "cleanup_required", "intervention"] },
    },
  });
}

const ADMIN_ACCOUNT_DELETION_IDENTIFIER = "__admin_account_deletion__";

type AdminAccountDeletionReservation =
  | { status: "reserved" }
  | {
      status: "blocked";
      reason: "already-authorized" | "checkout" | "customer" | "provisioning";
    }
  | {
      status: "blocked";
      reason: "subscription";
      // The plan whose subscription must be cancelled first.
      planId: string;
    };

/**
 * Reserve an account for an administrator and perform the billing preflight
 * under the same transaction that creates the deletion guard. Customer and
 * Checkout binding paths consult AccountDeletionIntent before committing, so
 * they cannot commit a new remote handle after this reservation is visible.
 */
export async function reserveAdminAccountDeletion({
  userId,
  now = new Date(),
  prisma,
}: {
  userId: string;
  now?: Date;
  prisma?: PrismaTransaction;
}): Promise<AdminAccountDeletionReservation> {
  const run = async (tx: PrismaTransaction) => {
    const activeIntent = await tx.accountDeletionIntent.findFirst({
      where: { userId, expiresAt: { gt: now } },
      select: { identifier: true, tokenHash: true },
    });
    if (activeIntent) {
      await prepareAccountDeletionOutboxes({ userId, now, prisma: tx });
      const pendingProvisioning = await tx.stripeCustomerProvisioning.count({
        where: {
          userId,
          status: { in: ["pending", "mapping", "cleanup_required", "intervention"] },
        },
      });
      if (pendingProvisioning > 0) return { status: "blocked", reason: "provisioning" } as const;
      const blockers = await inspectAccountDeletionBillingBlockers({ userId, prisma: tx });
      return Object.values(blockers).some((count) => count > 0)
        ? ({ status: "blocked", reason: "checkout" } as const)
        : ({ status: "reserved" } as const);
    }

    const identifier = `${ADMIN_ACCOUNT_DELETION_IDENTIFIER}:${userId}`;
    const tokenHash = identifier;
    const customer = await tx.customer.findUnique({
      where: { userId },
      select: { stripeId: true },
    });
    // Any plan's live subscription blocks deletion until it is settled; the
    // plan is named so the administrator is told what to cancel.
    const subscription = await tx.subscription.findFirst({
      where: { userId, status: { notIn: ["canceled", "incomplete_expired"] } },
      select: { status: true, planId: true },
    });
    if (subscription) {
      return { status: "blocked", reason: "subscription", planId: subscription.planId } as const;
    }
    await tx.accountDeletionIntent.upsert({
      where: { identifier_tokenHash: { identifier, tokenHash } },
      create: {
        identifier,
        tokenHash,
        userId,
        stripeCustomerId: customer?.stripeId ?? null,
        authorizedAt: now,
        expiresAt: new Date(now.getTime() + ACCOUNT_DELETION_INTENT_LIFETIME_MS),
      },
      update: {
        userId,
        stripeCustomerId: customer?.stripeId ?? null,
        authorizedAt: now,
        expiresAt: new Date(now.getTime() + ACCOUNT_DELETION_INTENT_LIFETIME_MS),
      },
    });
    await prepareAccountDeletionOutboxes({ userId, now, prisma: tx });
    const pendingProvisioning = await tx.stripeCustomerProvisioning.count({
      where: {
        userId,
        status: { in: ["pending", "mapping", "cleanup_required", "intervention"] },
      },
    });
    if (pendingProvisioning > 0) return { status: "blocked", reason: "provisioning" } as const;
    const blockers = await inspectAccountDeletionBillingBlockers({ userId, prisma: tx });
    if (Object.values(blockers).some((count) => count > 0))
      return { status: "blocked", reason: "checkout" } as const;

    const checkoutCleanup = await tx.stripeCheckoutCleanup.findFirst({
      where: { userId, status: { in: ["required", "retry"] } },
      select: { id: true },
    });
    if (checkoutCleanup) return { status: "blocked", reason: "checkout" } as const;

    return { status: "reserved" } as const;
  };

  return prisma ? await run(prisma) : await startRetryableTransaction(run);
}
