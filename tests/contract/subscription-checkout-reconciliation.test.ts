import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  cancelSubscription: vi.fn(),
  checkoutRetrieve: vi.fn(),
  deleteBoundSubscriptionCheckoutAttempt: vi.fn(),
  findBillingOfferById: vi.fn(),
  findSubscriptionCheckoutAttemptBySessionId: vi.fn(),
  findCustomerByUserId: vi.fn(),
  findStripeCustomerOwnershipByStripeId: vi.fn(),
  getSubscription: vi.fn(),
  invoicePaymentList: vi.fn(),
  reconcileSubscriptionObservation: vi.fn(),
  recordBillingRefundCancellation: vi.fn(),
  refundCreate: vi.fn(),
  resolveBillingOffer: vi.fn(),
  retrieveSubscription: vi.fn(),
  scheduleBillingRefundAttempt: vi.fn(),
  startRetryableTransaction: vi.fn(),
  throwIfUnauth: vi.fn(),
}));

vi.mock("@/lib/auth-guard", () => ({ throwIfUnauth: mocks.throwIfUnauth }));
vi.mock("@/lib/stripe/customer", () => ({
  createOrRetrieveOwnedCustomerId: vi.fn(),
}));
vi.mock("@/lib/stripe/config", () => ({
  createStripe: () => ({
    checkout: { sessions: { retrieve: mocks.checkoutRetrieve } },
    invoicePayments: { list: mocks.invoicePaymentList },
    refunds: { create: mocks.refundCreate },
    subscriptions: {
      cancel: mocks.cancelSubscription,
      retrieve: mocks.retrieveSubscription,
    },
    paymentIntents: { retrieve: vi.fn() },
  }),
}));
vi.mock("@/lib/stripe/subscription-billing", () => ({
  activateConfiguredSubscriptionOffer: vi.fn(),
  blocksNewSubscriptionCheckout: vi.fn(),
  resolveSubscriptionOffer: (_plan: unknown, ...args: unknown[]) =>
    mocks.resolveBillingOffer(...args),
}));
vi.mock("@beutl/db", () => ({
  deleteBoundSubscriptionCheckoutAttempt: mocks.deleteBoundSubscriptionCheckoutAttempt,
  findBillingOfferById: mocks.findBillingOfferById,
  findCustomerByUserId: mocks.findCustomerByUserId,
  findSubscriptionCheckoutAttemptBySessionId: mocks.findSubscriptionCheckoutAttemptBySessionId,
  findStripeCustomerOwnershipByStripeId: mocks.findStripeCustomerOwnershipByStripeId,
  getSubscription: mocks.getSubscription,
  reconcileSubscriptionObservation: mocks.reconcileSubscriptionObservation,
  recordBillingRefundCancellation: mocks.recordBillingRefundCancellation,
  scheduleBillingRefundAttempt: mocks.scheduleBillingRefundAttempt,
  startRetryableTransaction: mocks.startRetryableTransaction,
}));

import { reconcileStorageCheckoutSuccess } from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/billing/storage-actions";

const ownerMetadata = {
  beutlApplication: "beutl-web",
  beutlUserId: "user-1",
  planId: "storage",
  tier: "100gb",
  billingOfferId: "offer_100gb",
};

const storageOffer = {
  id: "offer_100gb",
  kind: "storage",
  stripePriceId: "price_100",
  stripeProductId: "prod_100gb",
  unitAmount: 500,
  currency: "usd",
  recurringInterval: "month",
  recurringIntervalCount: 1,
  tier: "100gb",
  checkoutEnabled: true,
};

const storageItems = () => ({
  data: [
    {
      quantity: 1,
      price: {
        id: "price_100",
        product: "prod_100gb",
        unit_amount: 500,
        currency: "usd",
        recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
      },
    },
  ],
});

describe("subscription checkout return reconciliation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STRIPE_STORAGE_PRICE_ID_100GB = "price_100";
    process.env.STRIPE_STORAGE_HISTORICAL_OFFERS = "";
    mocks.throwIfUnauth.mockResolvedValue({
      user: { id: "user-1", email: "user@example.com" },
    });
    mocks.findStripeCustomerOwnershipByStripeId.mockResolvedValue({
      stripeId: "cus_1",
      userId: "user-1",
      migrationCohort: null,
      verifiedAt: new Date(),
    });
    mocks.findCustomerByUserId.mockResolvedValue({
      userId: "user-1",
      stripeId: "cus_1",
    });
    mocks.findSubscriptionCheckoutAttemptBySessionId.mockResolvedValue({
      userId: "user-1",
      checkoutKey: "attempt-1",
      billingOfferId: "offer_100gb",
      stripeCheckoutSessionId: "cs_verified",
    });
    mocks.getSubscription.mockResolvedValue(null);
    mocks.findBillingOfferById.mockResolvedValue(storageOffer);
    mocks.reconcileSubscriptionObservation.mockResolvedValue({
      applied: true,
      subscription: { stripeSubscriptionId: "sub_1" },
    });
    mocks.resolveBillingOffer.mockResolvedValue(storageOffer);
    mocks.cancelSubscription.mockResolvedValue({ id: "sub_1", status: "canceled" });
    mocks.invoicePaymentList.mockResolvedValue({ data: [], has_more: false });
    mocks.refundCreate.mockResolvedValue({ id: "re_1", status: "succeeded" });
    mocks.scheduleBillingRefundAttempt.mockResolvedValue({ id: "bra_1" });
    mocks.recordBillingRefundCancellation.mockResolvedValue(true);
    mocks.startRetryableTransaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => await callback({ transaction: true }),
    );
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_1",
      customer: "cus_1",
      status: "active",
      created: 1_786_060_700,
      cancel_at_period_end: false,
      metadata: ownerMetadata,
      items: storageItems(),
    });
  });

  it("rejects a return that does not contain a Stripe Checkout Session ID", async () => {
    await expect(reconcileStorageCheckoutSuccess("forged")).resolves.toBe(false);
    expect(mocks.checkoutRetrieve).not.toHaveBeenCalled();
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
  });

  it("ignores an expired, forged, or inaccessible Checkout Session return", async () => {
    mocks.checkoutRetrieve.mockRejectedValue(
      Object.assign(new Error("No such checkout session"), {
        type: "StripeInvalidRequestError",
        statusCode: 404,
        code: "resource_missing",
      }),
    );

    await expect(reconcileStorageCheckoutSuccess("cs_unavailable")).resolves.toBe(false);

    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
    expect(mocks.findSubscriptionCheckoutAttemptBySessionId).not.toHaveBeenCalled();
  });

  it("does not mistake Stripe being unreachable for a bad Checkout Session return", async () => {
    mocks.checkoutRetrieve.mockRejectedValue(
      Object.assign(new Error("Connection reset"), {
        type: "StripeConnectionError",
      }),
    );

    await expect(reconcileStorageCheckoutSuccess("cs_unreachable")).rejects.toThrow(
      "Connection reset",
    );

    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
  });

  it("reconciles the exact completed and owned Checkout Session", async () => {
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_verified",
      created: 1_786_060_600,
      status: "complete",
      payment_status: "paid",
      mode: "subscription",
      customer: "cus_1",
      subscription: "sub_1",
      metadata: ownerMetadata,
    });

    await expect(reconcileStorageCheckoutSuccess("cs_verified")).resolves.toBe(true);
    expect(mocks.checkoutRetrieve).toHaveBeenCalledWith("cs_verified");
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        stripeSubscriptionId: "sub_1",
        billingOfferId: "offer_100gb",
        stripeEventId: "checkout:cs_verified",
      }),
    );
  });

  it("durably compensates a completed bound Checkout whose offer is no longer authorized", async () => {
    process.env.STRIPE_STORAGE_PRICE_ID_100GB = "price_100_v2";
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_verified",
      created: 1_786_060_600,
      status: "complete",
      payment_status: "paid",
      mode: "subscription",
      customer: "cus_1",
      subscription: "sub_1",
      invoice: "in_1",
      metadata: ownerMetadata,
    });
    mocks.invoicePaymentList.mockResolvedValue({
      data: [
        {
          id: "ip_1",
          amount_paid: 500,
          payment: { type: "payment_intent", payment_intent: "pi_1" },
        },
      ],
      has_more: false,
    });

    await expect(reconcileStorageCheckoutSuccess("cs_verified")).resolves.toBe(false);

    expect(mocks.scheduleBillingRefundAttempt).toHaveBeenCalledWith({
      disposition: "superseded-storage-checkout",
      sourceKey: "cs_verified:pi_1",
      stripeCustomerId: "cus_1",
      stripeCheckoutSessionId: "cs_verified",
      stripeSubscriptionId: "sub_1",
      stripeInvoiceId: "in_1",
      stripePaymentIntentId: "pi_1",
      prisma: { transaction: true },
    });
    expect(mocks.cancelSubscription).toHaveBeenCalled();
    expect(mocks.resolveBillingOffer).not.toHaveBeenCalled();
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).toHaveBeenCalledWith({
      userId: "user-1",
      checkoutKey: "attempt-1",
      stripeCheckoutSessionId: "cs_verified",
    });
  });

  it("rejects a completed Session owned by another account", async () => {
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_verified",
      created: 1_786_060_600,
      status: "complete",
      payment_status: "paid",
      mode: "subscription",
      customer: "cus_1",
      subscription: "sub_1",
      metadata: { ...ownerMetadata, beutlUserId: "user-2" },
    });

    await expect(reconcileStorageCheckoutSuccess("cs_verified")).resolves.toBe(false);
    expect(mocks.retrieveSubscription).not.toHaveBeenCalled();
  });

  it("cancels and refunds a completed Session for a superseded customer", async () => {
    mocks.findCustomerByUserId.mockResolvedValue({
      userId: "user-1",
      stripeId: "cus_current",
    });
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_verified",
      created: 1_786_060_600,
      status: "complete",
      payment_status: "paid",
      mode: "subscription",
      customer: "cus_1",
      subscription: "sub_1",
      invoice: "in_1",
      metadata: ownerMetadata,
    });
    mocks.invoicePaymentList.mockResolvedValue({
      data: [
        {
          id: "ip_1",
          amount_paid: 500,
          payment: { type: "payment_intent", payment_intent: "pi_1" },
        },
      ],
      has_more: false,
    });

    await expect(reconcileStorageCheckoutSuccess("cs_verified")).resolves.toBe(false);

    expect(mocks.cancelSubscription).toHaveBeenCalledWith(
      "sub_1",
      { invoice_now: false, prorate: false },
      {
        idempotencyKey: "beutl:superseded-storage-checkout-cancel:cs_verified",
      },
    );
    expect(mocks.scheduleBillingRefundAttempt).toHaveBeenCalledWith({
      disposition: "superseded-storage-checkout",
      sourceKey: "cs_verified:pi_1",
      stripeCustomerId: "cus_1",
      stripeCheckoutSessionId: "cs_verified",
      stripeSubscriptionId: "sub_1",
      stripeInvoiceId: "in_1",
      stripePaymentIntentId: "pi_1",
      prisma: { transaction: true },
    });
    expect(mocks.recordBillingRefundCancellation).toHaveBeenCalledWith({
      attemptId: "bra_1",
      now: expect.any(Date),
    });
    expect(mocks.refundCreate).not.toHaveBeenCalled();
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
  });

  it("orders Checkout success by subscription creation rather than session opening", async () => {
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_new",
      // The user opened Checkout before the old subscription was canceled.
      created: 1_786_060_600,
      status: "complete",
      payment_status: "paid",
      mode: "subscription",
      customer: "cus_1",
      subscription: "sub_new",
      metadata: ownerMetadata,
    });
    mocks.getSubscription.mockResolvedValue({
      stripeSubscriptionId: "sub_old",
      status: "canceled",
      stripeEventCreatedAt: new Date(1_786_060_800_000),
    });
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_new",
      customer: "cus_1",
      status: "active",
      created: 1_786_060_901,
      cancel_at_period_end: false,
      metadata: ownerMetadata,
      items: storageItems(),
    });
    mocks.reconcileSubscriptionObservation.mockResolvedValue({
      applied: true,
      subscription: { stripeSubscriptionId: "sub_new" },
    });

    await expect(reconcileStorageCheckoutSuccess("cs_new")).resolves.toBe(true);
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        stripeSubscriptionId: "sub_new",
        stripeEventCreatedAt: new Date(1_786_060_901_000),
        replaceExistingSubscription: true,
      }),
    );
  });

  it("rejects replay of an old success URL after a newer subscription is established", async () => {
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_old",
      created: 1_786_060_600,
      status: "complete",
      payment_status: "paid",
      mode: "subscription",
      customer: "cus_1",
      subscription: "sub_old",
      metadata: ownerMetadata,
    });
    mocks.findSubscriptionCheckoutAttemptBySessionId.mockResolvedValue(null);
    mocks.getSubscription.mockResolvedValue({
      stripeSubscriptionId: "sub_new",
      status: "active",
      stripeEventCreatedAt: new Date(1_786_060_900_000),
    });
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_old",
      customer: "cus_1",
      status: "canceled",
      created: 1_786_060_601,
      cancel_at_period_end: false,
      metadata: ownerMetadata,
      items: { data: [] },
    });

    await expect(reconcileStorageCheckoutSuccess("cs_old")).resolves.toBe(false);
    expect(mocks.resolveBillingOffer).not.toHaveBeenCalled();
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).not.toHaveBeenCalled();
  });

  it("treats reloading the same successful Session as idempotent", async () => {
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_verified",
      created: 1_786_060_600,
      status: "complete",
      payment_status: "paid",
      mode: "subscription",
      customer: "cus_1",
      subscription: "sub_1",
      metadata: ownerMetadata,
    });
    mocks.findSubscriptionCheckoutAttemptBySessionId.mockResolvedValue(null);
    mocks.getSubscription.mockResolvedValue({
      stripeSubscriptionId: "sub_1",
      status: "active",
    });
    mocks.reconcileSubscriptionObservation.mockResolvedValue({
      applied: false,
      subscription: { stripeSubscriptionId: "sub_1" },
    });

    await expect(reconcileStorageCheckoutSuccess("cs_verified")).resolves.toBe(true);
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).not.toHaveBeenCalled();
  });
});
