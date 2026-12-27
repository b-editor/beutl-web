import Stripe from "stripe";
import { createStripeClient } from "../stripe-client";
import {
  claimPackagePaymentRefundAttempt,
  completePackagePaymentRefundAttempt,
  listDuePackagePaymentRefundAttempts,
  markPackagePaymentRefundIntervention,
  reschedulePackagePaymentRefundAttempt,
} from "@beutl/db";

const LEASE_MS = 10 * 60_000;
const MAX_ATTEMPTS = 12;
const BASE_RETRY_MS = 5 * 60_000;
const MAX_RETRY_MS = 6 * 60 * 60_000;

type PackagePaymentRefundReconcileResult = {
  inspected: number;
  claimed: number;
  refunded: number;
  pending: number;
  interventionRequired: number;
};

type PackagePaymentRefundAttemptReconcileResult = {
  status: "not-configured" | "not-claimed" | "refunded" | "pending" | "intervention-required";
};

type PackagePaymentRefundStripeClient = Pick<Stripe, "paymentIntents" | "refunds">;

function delay(attempts: number): number {
  return Math.min(BASE_RETRY_MS * 2 ** Math.min(Math.max(attempts - 1, 0), 6), MAX_RETRY_MS);
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2_000);
}

async function deferOrEscalate({
  id,
  leaseToken,
  attempts,
  now,
  reason,
}: {
  id: string;
  leaseToken: string;
  attempts: number;
  now: Date;
  reason: string;
}): Promise<PackagePaymentRefundAttemptReconcileResult> {
  if (attempts >= MAX_ATTEMPTS) {
    await markPackagePaymentRefundIntervention({
      id,
      leaseToken,
      lastError: reason,
    });
    return { status: "intervention-required" };
  }
  await reschedulePackagePaymentRefundAttempt({
    id,
    leaseToken,
    notBefore: new Date(now.getTime() + delay(attempts)),
    lastError: reason,
  });
  return { status: "pending" };
}

export async function reconcilePackagePaymentRefunds(
  now = new Date(),
  secretKey = process.env.STRIPE_SECRET_KEY,
  stripeClient?: PackagePaymentRefundStripeClient,
): Promise<PackagePaymentRefundReconcileResult> {
  if (!stripeClient && !secretKey) {
    return { inspected: 0, claimed: 0, refunded: 0, pending: 0, interventionRequired: 0 };
  }
  const stripe = stripeClient ?? createStripeClient(secretKey!);
  const due = await listDuePackagePaymentRefundAttempts({ now });
  const result: PackagePaymentRefundReconcileResult = {
    inspected: due.length,
    claimed: 0,
    refunded: 0,
    pending: 0,
    interventionRequired: 0,
  };
  for (const candidate of due) {
    const outcome = await reconcilePackagePaymentRefundAttempt({
      id: candidate.id,
      now,
      stripeClient: stripe,
    });
    if (outcome.status === "not-claimed" || outcome.status === "not-configured") {
      continue;
    }
    result.claimed++;
    if (outcome.status === "refunded") result.refunded++;
    else if (outcome.status === "pending") result.pending++;
    else result.interventionRequired++;
  }
  return result;
}

/** Reconciles exactly one due attempt through the same canonical Stripe path as the scheduler. */
export async function reconcilePackagePaymentRefundAttempt({
  id,
  now = new Date(),
  secretKey = process.env.STRIPE_SECRET_KEY,
  stripeClient,
}: {
  id: string;
  now?: Date;
  secretKey?: string;
  stripeClient?: PackagePaymentRefundStripeClient;
}): Promise<PackagePaymentRefundAttemptReconcileResult> {
  if (!stripeClient && !secretKey) return { status: "not-configured" };
  const stripe = stripeClient ?? createStripeClient(secretKey!);
  const leaseToken = crypto.randomUUID();
  const claimed = await claimPackagePaymentRefundAttempt({
    id,
    now,
    leaseToken,
    leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
  });
  if (!claimed) return { status: "not-claimed" };
  if (claimed.attempts > MAX_ATTEMPTS) {
    await markPackagePaymentRefundIntervention({
      id: claimed.id,
      leaseToken,
      lastError:
        claimed.lastError ?? "Package payment refund exceeded maximum attempts after lease expiry",
    });
    return { status: "intervention-required" };
  }

  try {
    const paymentIntent = await stripe.paymentIntents.retrieve(claimed.paymentIntentId);
    if (
      paymentIntent.metadata.beutlPurchaseKind !== "package" ||
      paymentIntent.status !== "succeeded" ||
      paymentIntent.amount_received !== paymentIntent.amount ||
      paymentIntent.amount !== claimed.amount ||
      paymentIntent.currency.toLowerCase() !== claimed.currency.toLowerCase() ||
      !paymentIntent.customer ||
      (claimed.userId && paymentIntent.metadata.beutlUserId !== claimed.userId) ||
      (claimed.packageId && paymentIntent.metadata.packageId !== claimed.packageId) ||
      (claimed.customerId &&
        (typeof paymentIntent.customer === "string"
          ? paymentIntent.customer
          : paymentIntent.customer.id) !== claimed.customerId)
    ) {
      throw new Error("Package payment refund canonical identity mismatch");
    }
    const refunds: Stripe.Refund[] = [];
    let refundCursor: string | undefined;
    for (;;) {
      const page = await stripe.refunds.list({
        payment_intent: claimed.paymentIntentId,
        limit: 100,
        ...(refundCursor ? { starting_after: refundCursor } : {}),
      });
      refunds.push(...page.data);
      if (!page.has_more) break;
      refundCursor = page.data.at(-1)?.id;
      if (!refundCursor) throw new Error("Stripe returned an empty refund page with has_more");
    }
    const succeededAmount = refunds
      .filter((refund) => refund.status === "succeeded")
      .reduce((sum, refund) => sum + refund.amount, 0);
    const nonTerminalAmount = refunds
      .filter(
        (refund) =>
          refund.status !== "succeeded" &&
          refund.status !== "failed" &&
          refund.status !== "canceled",
      )
      .reduce((sum, refund) => sum + refund.amount, 0);
    if (succeededAmount >= claimed.amount) {
      if ((await completePackagePaymentRefundAttempt({ id: claimed.id, leaseToken })).count !== 1)
        throw new Error("Package refund lease lost");
      return { status: "refunded" };
    }
    const nonTerminalRefunds = refunds.filter(
      (refund) =>
        refund.status !== "succeeded" && refund.status !== "failed" && refund.status !== "canceled",
    );
    if (nonTerminalRefunds.length > 0) {
      return await deferOrEscalate({
        id: claimed.id,
        leaseToken,
        attempts: claimed.attempts,
        now,
        reason: `Stripe refund remains nonterminal (${nonTerminalAmount} reserved)`,
      });
    }
    const failedRefunds = refunds.filter(
      (refund) => refund.status === "failed" || refund.status === "canceled",
    );
    const failedAmount = failedRefunds.reduce((sum, refund) => sum + refund.amount, 0);
    const refund = await stripe.refunds.create(
      {
        payment_intent: claimed.paymentIntentId,
        amount: claimed.amount - succeededAmount,
        metadata: { packagePaymentRefundAttemptId: claimed.id },
      },
      {
        idempotencyKey: `beutl:package-payment-refund:${claimed.id}:${succeededAmount}:${failedRefunds.length}:${failedAmount}`,
      },
    );
    if (refund.status === "succeeded") {
      if ((await completePackagePaymentRefundAttempt({ id: claimed.id, leaseToken })).count !== 1)
        throw new Error("Package refund lease lost");
      return { status: "refunded" };
    }
    if (refund.status === "failed" || refund.status === "canceled") {
      await markPackagePaymentRefundIntervention({
        id: claimed.id,
        leaseToken,
        lastError:
          `Stripe refund ${refund.id ?? ""} reached ${refund.status}; manual intervention required`.trim(),
      });
      return { status: "intervention-required" };
    }
    return await deferOrEscalate({
      id: claimed.id,
      leaseToken,
      attempts: claimed.attempts,
      now,
      reason: `Stripe refund remains ${refund.status ?? "unknown"}`,
    });
  } catch (error) {
    return await deferOrEscalate({
      id: claimed.id,
      leaseToken,
      attempts: claimed.attempts,
      now,
      reason: message(error),
    });
  }
}
