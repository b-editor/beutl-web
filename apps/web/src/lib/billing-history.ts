import { formatAmount, formatDate, profileDisplayName } from "@beutl/core";
import { formatStoragePlanLabel } from "./storage-plan-label";
import type { BillingDocumentLink, SubscriptionPaymentRecord } from "./stripe/billing-documents";

export function packagePaymentReversalTranslationKey(payment: {
  revokedAt: Date | null;
}): "account:billing.paymentReversed" | null {
  return payment.revokedAt === null ? null : "account:billing.paymentReversed";
}

export type BillingHistoryEntry = {
  id: string;
  kind: "subscription" | "package";
  paidAt: Date;
  product: string;
  detail: string | null;
  // null when the charge predates amount capture, or when a revocation created
  // the row before its success event arrived.
  amount: { value: number; currency: string } | null;
  reversalNote: string | null;
  // null when Stripe could not be reached, or when the payment is older than
  // the window the document lookup covers.
  document: BillingDocumentLink | null;
};

type PackagePaymentRow = {
  id: string;
  paymentId: string;
  packageId: string;
  stripePaymentAmount: number | null;
  stripeCurrency: string | null;
  revokedAt: Date | null;
  createdAt: Date;
};

type PackageSummary = {
  name: string;
  displayName: string | null;
  user: {
    Profile: { displayName: string | null; userName: string } | null;
  };
};

// i18next 27 types t() as one call with a key alone and another with
// interpolation values, so it no longer fits a single signature whose options
// are optional.
type Translate = {
  (key: string): string;
  (key: string, options: Record<string, unknown>): string;
};

function subscriptionReversalNote(
  payment: SubscriptionPaymentRecord,
  t: Translate,
  lang: string,
): string | null {
  if (payment.disputed || payment.refundedAmount >= payment.amount.value) {
    return t("account:billing.paymentReversed");
  }
  if (payment.refundedAmount > 0) {
    return t("account:billing.paymentPartiallyRefunded", {
      amount: formatAmount(payment.refundedAmount, payment.amount.currency, lang),
    });
  }
  return null;
}

// Merges the money-in ledgers into one display list. Subscription payments come
// from Stripe rather than a local table, so they arrive already resolved; the
// builder itself stays free of I/O, which is what stops the per-row Stripe
// lookup from returning.
export function buildBillingHistory({
  subscriptionPayments,
  payments,
  packagesById,
  documentByPaymentIntentId,
  t,
  lang,
}: {
  subscriptionPayments: readonly SubscriptionPaymentRecord[];
  payments: readonly PackagePaymentRow[];
  packagesById: ReadonlyMap<string, PackageSummary>;
  documentByPaymentIntentId: ReadonlyMap<string, BillingDocumentLink>;
  t: Translate;
  lang: string;
}): BillingHistoryEntry[] {
  const subscriptionEntries = subscriptionPayments.map((payment): BillingHistoryEntry => ({
    id: payment.id,
    kind: "subscription",
    paidAt: payment.paidAt,
    product: formatStoragePlanLabel(t, payment.tier),
    detail: t("account:billing.subscriptionPeriod", {
      start: formatDate(payment.periodStart, lang),
      end: formatDate(payment.periodEnd, lang),
    }),
    amount: payment.amount,
    reversalNote: subscriptionReversalNote(payment, t, lang),
    document: payment.document,
  }));

  const packageEntries = payments.map((payment): BillingHistoryEntry => {
    const pkg = packagesById.get(payment.packageId);
    const reversalKey = packagePaymentReversalTranslationKey(payment);
    return {
      id: payment.id,
      kind: "package",
      paidAt: payment.createdAt,
      // UserPaymentHistory holds no relation to Package, so the only realistic
      // reason a lookup misses is that the package was deleted.
      product: pkg ? pkg.displayName || pkg.name : t("account:billing.unknownPackage"),
      detail: profileDisplayName(pkg?.user.Profile) || t("account:billing.unknownSeller"),
      amount:
        payment.stripePaymentAmount !== null && payment.stripeCurrency !== null
          ? {
              value: payment.stripePaymentAmount,
              currency: payment.stripeCurrency,
            }
          : null,
      reversalNote: reversalKey ? t(reversalKey) : null,
      document: documentByPaymentIntentId.get(payment.paymentId) ?? null,
    };
  });

  return [...subscriptionEntries, ...packageEntries].sort(
    (left, right) => right.paidAt.getTime() - left.paidAt.getTime(),
  );
}
