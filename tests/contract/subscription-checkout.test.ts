import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  checkoutCreate: vi.fn(),
  checkoutExpire: vi.fn(),
  checkoutRetrieve: vi.fn(),
  pricesRetrieve: vi.fn(),
  activateBillingOffer: vi.fn(),
  bindSubscriptionCheckoutSession: vi.fn(),
  createOrRetrieveOwnedCustomerId: vi.fn(),
  deleteBoundSubscriptionCheckoutAttempt: vi.fn(),
  findBillingOfferById: vi.fn(),
  getOrCreateSubscriptionCheckoutAttempt: vi.fn(),
  getSubscription: vi.fn(),
  setSubscriptionCheckoutAttemptParams: vi.fn(),
  portalCreate: vi.fn(),
  portalConfigurationRetrieve: vi.fn(),
  invoicePaymentList: vi.fn(),
  recordBillingRefundCancellation: vi.fn(),
  scheduleBillingRefundAttempt: vi.fn(),
  startRetryableTransaction: vi.fn(),
  subscriptionCancel: vi.fn(),
  subscriptionList: vi.fn(),
  subscriptionRetrieve: vi.fn(),
  throwIfUnauth: vi.fn(),
}));

vi.mock("@/lib/auth-guard", () => ({
  throwIfUnauth: mocks.throwIfUnauth,
}));
vi.mock("@/lib/stripe/customer", () => ({
  createOrRetrieveOwnedCustomerId: mocks.createOrRetrieveOwnedCustomerId,
}));
vi.mock("@/lib/stripe/config", () => ({
  createStripe: () => ({
    checkout: {
      sessions: {
        create: mocks.checkoutCreate,
        expire: mocks.checkoutExpire,
        retrieve: mocks.checkoutRetrieve,
      },
    },
    billingPortal: {
      configurations: { retrieve: mocks.portalConfigurationRetrieve },
      sessions: { create: mocks.portalCreate },
    },
    invoicePayments: { list: mocks.invoicePaymentList },
    subscriptions: {
      cancel: mocks.subscriptionCancel,
      list: mocks.subscriptionList,
      retrieve: mocks.subscriptionRetrieve,
    },
    prices: { retrieve: mocks.pricesRetrieve },
  }),
}));
vi.mock("@beutl/db", () => ({
  activateBillingOffer: mocks.activateBillingOffer,
  bindSubscriptionCheckoutSession: mocks.bindSubscriptionCheckoutSession,
  deleteBoundSubscriptionCheckoutAttempt: mocks.deleteBoundSubscriptionCheckoutAttempt,
  findBillingOfferById: mocks.findBillingOfferById,
  getOrCreateSubscriptionCheckoutAttempt: mocks.getOrCreateSubscriptionCheckoutAttempt,
  getSubscription: mocks.getSubscription,
  recordBillingRefundCancellation: mocks.recordBillingRefundCancellation,
  scheduleBillingRefundAttempt: mocks.scheduleBillingRefundAttempt,
  setSubscriptionCheckoutAttemptParams: mocks.setSubscriptionCheckoutAttemptParams,
  startRetryableTransaction: mocks.startRetryableTransaction,
}));
import { createPaymentMethodPortalLink } from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/billing/actions";
import { createStorageCheckout } from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/billing/storage-actions";

// Subscribes the way the tier dialog does: the form carries only the tier.
function subscribe(): Promise<void> {
  const form = new FormData();
  form.set("tier", "100gb");
  return createStorageCheckout(form);
}

// How a Checkout that was already created, bound, or superseded is resolved
// before a new one is offered. storage-checkout.test.ts covers the tiers.
describe("subscription checkout recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setSubscriptionCheckoutAttemptParams.mockResolvedValue({ count: 1 });
    process.env.PUBLIC_ORIGIN = "https://beutl.example";
    process.env.STRIPE_STORAGE_PRICE_ID_100GB = "price_100";
    process.env.STRIPE_STORAGE_HISTORICAL_OFFERS = "";
    process.env.STRIPE_BILLING_PORTAL_CONFIGURATION_ID = "bpc_safe";
    mocks.throwIfUnauth.mockResolvedValue({
      user: {
        id: "user-1",
        email: "user@example.com",
      },
    });
    mocks.createOrRetrieveOwnedCustomerId.mockResolvedValue("cus_1");
    mocks.portalConfigurationRetrieve.mockResolvedValue({
      id: "bpc_safe",
      active: true,
      features: {
        subscription_cancel: { enabled: true, mode: "at_period_end" },
        subscription_update: { enabled: false },
      },
    });
    mocks.subscriptionList.mockResolvedValue({ data: [] });
    mocks.invoicePaymentList.mockResolvedValue({ data: [], has_more: false });
    mocks.pricesRetrieve.mockImplementation(async (priceId: string) => ({
      id: priceId,
      active: true,
      type: "recurring",
      unit_amount: 500,
      currency: "usd",
      product: "prod_100gb",
      recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
    }));
    mocks.activateBillingOffer.mockImplementation(async ({ terms }) => ({
      ...terms,
      id: "offer_100gb",
      checkoutEnabled: true,
    }));
    mocks.findBillingOfferById.mockImplementation(async ({ id }) => ({
      id,
      kind: "storage",
      stripePriceId: id === "offer_100gb" ? "price_100" : "price_old",
      stripeProductId: id === "offer_100gb" ? "prod_100gb" : "prod_old",
      unitAmount: 500,
      currency: "usd",
      recurringInterval: "month",
      recurringIntervalCount: 1,
      tier: "100gb",
      checkoutEnabled: id === "offer_100gb",
    }));
    mocks.getOrCreateSubscriptionCheckoutAttempt.mockResolvedValue({
      userId: "user-1",
      checkoutKey: "attempt-1",
      billingOfferId: "offer_100gb",
      tier: "100gb",
      stripeCheckoutSessionId: null,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    mocks.bindSubscriptionCheckoutSession.mockResolvedValue("bound");
    mocks.deleteBoundSubscriptionCheckoutAttempt.mockResolvedValue(true);
    mocks.checkoutCreate.mockResolvedValue({
      id: "cs_1",
      mode: "subscription",
      status: "open",
      customer: "cus_1",
      expires_at: Math.floor(Date.now() / 1000) + 86_400,
      url: "https://checkout.stripe.com/session",
    });
    mocks.checkoutExpire.mockResolvedValue({ id: "cs_1", status: "expired" });
    mocks.subscriptionCancel.mockResolvedValue({
      id: "sub_old",
      customer: "cus_1",
      status: "canceled",
    });
    mocks.scheduleBillingRefundAttempt.mockResolvedValue({ id: "bra_1" });
    mocks.recordBillingRefundCancellation.mockResolvedValue(true);
    mocks.startRetryableTransaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => await callback({ transaction: true }),
    );
  });

  it("resolves a pre-promotion replay before rotating to a new Checkout", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    const legacyParams = {
      customer: "cus_1",
      mode: "subscription",
      line_items: [{ price: "price_100", quantity: 1 }],
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      subscription_data: {
        metadata: {
          beutlApplication: "beutl-web",
          beutlUserId: "user-1",
          planId: "storage",
          billingOfferId: "offer_100gb",
          tier: "100gb",
        },
      },
      success_url:
        "https://beutl.example/dashboard/account/billing?checkout=storage-success&session_id={CHECKOUT_SESSION_ID}",
      cancel_url: "https://beutl.example/dashboard/account/billing",
    };
    const reorderedLegacyParams = {
      cancel_url: legacyParams.cancel_url,
      success_url: legacyParams.success_url,
      subscription_data: {
        metadata: Object.fromEntries(
          Object.entries(legacyParams.subscription_data.metadata).reverse(),
        ),
      },
      metadata: Object.fromEntries(Object.entries(legacyParams.metadata).reverse()),
      line_items: legacyParams.line_items,
      mode: legacyParams.mode,
      customer: legacyParams.customer,
    };
    mocks.getOrCreateSubscriptionCheckoutAttempt
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-legacy",
        billingOfferId: "offer_100gb",
        tier: "100gb",
        stripeCheckoutSessionId: null,
        paramsJson: JSON.stringify(reorderedLegacyParams),
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-current",
        billingOfferId: "offer_100gb",
        tier: "100gb",
        stripeCheckoutSessionId: null,
        paramsJson: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      });

    await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.checkoutCreate).toHaveBeenNthCalledWith(1, reorderedLegacyParams, {
      idempotencyKey: "storage-checkout:attempt-legacy",
    });
    expect(mocks.checkoutExpire).toHaveBeenCalledWith("cs_1");
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).toHaveBeenCalledWith({
      userId: "user-1",
      checkoutKey: "attempt-legacy",
      stripeCheckoutSessionId: "cs_1",
    });
    expect(mocks.checkoutCreate).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ allow_promotion_codes: true }),
      { idempotencyKey: "storage-checkout:attempt-current" },
    );
    expect(mocks.setSubscriptionCheckoutAttemptParams).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutKey: "attempt-current" }),
    );
  });

  it("reuses one idempotency key for concurrent checkout requests", async () => {
    mocks.getSubscription.mockResolvedValue(null);

    const results = await Promise.allSettled([subscribe(), subscribe()]);

    expect(results.every((result) => result.status === "rejected")).toBe(true);
    expect(mocks.checkoutCreate).toHaveBeenCalledTimes(2);
    expect(mocks.checkoutCreate.mock.calls.map((call) => call[1]?.idempotencyKey)).toEqual([
      "storage-checkout:attempt-1",
      "storage-checkout:attempt-1",
    ]);
  });

  it("expires a bound pre-promotion Checkout before creating a replacement", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    const legacySession = {
      id: "cs_pre_promotion",
      customer: "cus_1",
      mode: "subscription",
      status: "open",
      url: "https://checkout.stripe.com/pre-promotion",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      line_items: {
        data: [{ quantity: 1, price: { id: "price_100" } }],
      },
    };
    mocks.getOrCreateSubscriptionCheckoutAttempt
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-pre-promotion",
        billingOfferId: "offer_100gb",
        tier: "100gb",
        stripeCheckoutSessionId: legacySession.id,
        paramsJson: JSON.stringify({ mode: "subscription" }),
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-current",
        billingOfferId: "offer_100gb",
        tier: "100gb",
        stripeCheckoutSessionId: null,
        paramsJson: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
    mocks.checkoutRetrieve.mockResolvedValue(legacySession);
    mocks.checkoutExpire.mockResolvedValue({
      ...legacySession,
      status: "expired",
      url: null,
    });

    await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.checkoutExpire).toHaveBeenCalledWith(legacySession.id);
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).toHaveBeenCalledWith({
      userId: "user-1",
      checkoutKey: "attempt-pre-promotion",
      stripeCheckoutSessionId: legacySession.id,
    });
    expect(mocks.checkoutCreate).toHaveBeenCalledTimes(1);
    expect(mocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({ allow_promotion_codes: true }),
      expect.objectContaining({
        idempotencyKey: "storage-checkout:attempt-current",
      }),
    );
  });

  it("keeps a pre-promotion Checkout that completes during expiry", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    const legacySession = {
      id: "cs_pre_promotion_race",
      customer: "cus_1",
      mode: "subscription",
      status: "open",
      url: "https://checkout.stripe.com/pre-promotion-race",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      line_items: {
        data: [{ quantity: 1, price: { id: "price_100" } }],
      },
    };
    mocks.getOrCreateSubscriptionCheckoutAttempt.mockResolvedValue({
      userId: "user-1",
      checkoutKey: "attempt-pre-promotion-race",
      billingOfferId: "offer_100gb",
      tier: "100gb",
      stripeCheckoutSessionId: legacySession.id,
      paramsJson: JSON.stringify({ mode: "subscription" }),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    mocks.checkoutRetrieve.mockResolvedValueOnce(legacySession).mockResolvedValueOnce({
      ...legacySession,
      status: "complete",
      url: null,
    });
    mocks.checkoutExpire.mockRejectedValue(new Error("Checkout Session already completed"));

    await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.checkoutRetrieve).toHaveBeenCalledTimes(2);
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
    expect(mocks.scheduleBillingRefundAttempt).not.toHaveBeenCalled();
    expect(mocks.subscriptionCancel).not.toHaveBeenCalled();
  });

  it("reuses an open Checkout bound to an explicitly authorized historical offer", async () => {
    process.env.STRIPE_STORAGE_PRICE_ID_100GB = "price_100_v2";
    process.env.STRIPE_STORAGE_HISTORICAL_OFFERS = "price_old:prod_old:100gb";
    mocks.pricesRetrieve.mockResolvedValue({
      id: "price_100_v2",
      active: true,
      type: "recurring",
      unit_amount: 500,
      currency: "usd",
      product: "prod_100gb_v2",
      recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
    });
    mocks.getOrCreateSubscriptionCheckoutAttempt.mockResolvedValue({
      userId: "user-1",
      checkoutKey: "attempt-old",
      billingOfferId: "offer_old",
      tier: "100gb",
      stripeCheckoutSessionId: "cs_old",
      paramsJson: JSON.stringify({ allow_promotion_codes: true }),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_old",
      customer: "cus_1",
      mode: "subscription",
      status: "open",
      url: "https://checkout.stripe.com/historical",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_old",
        tier: "100gb",
      },
      line_items: {
        data: [{ quantity: 1, price: { id: "price_old" } }],
      },
    });

    await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.checkoutRetrieve).toHaveBeenCalledWith("cs_old", {
      expand: ["line_items.data.price"],
    });
    expect(mocks.checkoutExpire).not.toHaveBeenCalled();
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it("revalidates an open bound Checkout after its local expiry", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    mocks.getOrCreateSubscriptionCheckoutAttempt.mockResolvedValue({
      userId: "user-1",
      checkoutKey: "attempt-expired-cache",
      billingOfferId: "offer_100gb",
      tier: "100gb",
      stripeCheckoutSessionId: "cs_still_open",
      paramsJson: JSON.stringify({ allow_promotion_codes: true }),
      expiresAt: new Date(Date.now() - 1),
    });
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_still_open",
      customer: "cus_1",
      mode: "subscription",
      status: "open",
      url: "https://checkout.stripe.com/still-open",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      line_items: {
        data: [{ quantity: 1, price: { id: "price_100" } }],
      },
    });

    await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.checkoutRetrieve).toHaveBeenCalledWith("cs_still_open", {
      expand: ["line_items.data.price"],
    });
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it("expires an unauthorized open historical Checkout and creates the current offer", async () => {
    mocks.getOrCreateSubscriptionCheckoutAttempt
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-old",
        billingOfferId: "offer_old",
        tier: "100gb",
        stripeCheckoutSessionId: "cs_old",
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-current",
        billingOfferId: "offer_100gb",
        tier: "100gb",
        stripeCheckoutSessionId: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_old",
      customer: "cus_1",
      mode: "subscription",
      status: "open",
      url: "https://checkout.stripe.com/old",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_old",
        tier: "100gb",
      },
      line_items: {
        data: [{ quantity: 1, price: { id: "price_old" } }],
      },
    });
    mocks.checkoutExpire.mockResolvedValue({ id: "cs_old", status: "expired" });

    await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.checkoutExpire).toHaveBeenCalledWith("cs_old");
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).toHaveBeenCalledWith({
      userId: "user-1",
      checkoutKey: "attempt-old",
      stripeCheckoutSessionId: "cs_old",
    });
    expect(mocks.checkoutCreate).toHaveBeenCalledTimes(1);
    expect(mocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        line_items: [{ price: "price_100", quantity: 1 }],
      }),
      expect.any(Object),
    );
    expect(mocks.scheduleBillingRefundAttempt).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "durably compensates an unauthorized completed Checkout%s",
    async (completedDuringExpire) => {
      const openSession = {
        id: "cs_old",
        customer: "cus_1",
        mode: "subscription",
        status: "open",
        url: "https://checkout.stripe.com/old",
        metadata: {
          beutlApplication: "beutl-web",
          beutlUserId: "user-1",
          planId: "storage",
          billingOfferId: "offer_old",
          tier: "100gb",
        },
        line_items: {
          data: [{ quantity: 1, price: { id: "price_old" } }],
        },
      };
      const completedSession = {
        ...openSession,
        status: "complete",
        payment_status: "paid",
        subscription: "sub_old",
        invoice: "in_old",
        url: null,
      };
      mocks.getOrCreateSubscriptionCheckoutAttempt
        .mockResolvedValueOnce({
          userId: "user-1",
          checkoutKey: "attempt-old",
          billingOfferId: "offer_old",
          tier: "100gb",
          stripeCheckoutSessionId: "cs_old",
          expiresAt: new Date(Date.now() + 86_400_000),
        })
        .mockResolvedValueOnce({
          userId: "user-1",
          checkoutKey: "attempt-current",
          billingOfferId: "offer_100gb",
          tier: "100gb",
          stripeCheckoutSessionId: null,
          expiresAt: new Date(Date.now() + 86_400_000),
        });
      if (completedDuringExpire) {
        mocks.checkoutRetrieve
          .mockResolvedValueOnce(openSession)
          .mockResolvedValueOnce(completedSession);
        mocks.checkoutExpire.mockRejectedValueOnce(new Error("Checkout Session already completed"));
      } else {
        mocks.checkoutRetrieve.mockResolvedValueOnce(completedSession);
      }
      mocks.subscriptionRetrieve.mockResolvedValue({
        id: "sub_old",
        customer: "cus_1",
        status: "active",
        latest_invoice: "in_old",
        metadata: {
          beutlApplication: "beutl-web",
          beutlUserId: "user-1",
          planId: "storage",
          billingOfferId: "offer_old",
          tier: "100gb",
        },
        items: {
          data: [
            {
              quantity: 1,
              price: {
                id: "price_old",
                product: "prod_old",
                unit_amount: 500,
                currency: "usd",
                recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
              },
            },
          ],
        },
      });
      mocks.invoicePaymentList.mockResolvedValue({
        data: [
          {
            id: "ip_old",
            amount_paid: 500,
            payment: { type: "payment_intent", payment_intent: "pi_old" },
          },
        ],
        has_more: false,
      });

      await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");

      expect(mocks.scheduleBillingRefundAttempt).toHaveBeenCalledWith({
        disposition: "superseded-storage-checkout",
        sourceKey: "cs_old:pi_old",
        stripeCustomerId: "cus_1",
        stripeCheckoutSessionId: "cs_old",
        stripeSubscriptionId: "sub_old",
        stripeInvoiceId: "in_old",
        stripePaymentIntentId: "pi_old",
        prisma: { transaction: true },
      });
      expect(mocks.subscriptionCancel).toHaveBeenCalled();
      expect(mocks.checkoutCreate).toHaveBeenCalledTimes(1);
      expect(mocks.deleteBoundSubscriptionCheckoutAttempt).toHaveBeenCalledWith({
        userId: "user-1",
        checkoutKey: "attempt-old",
        stripeCheckoutSessionId: "cs_old",
      });
    },
  );

  it("expires a newly created session when its database binding was superseded", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    mocks.getOrCreateSubscriptionCheckoutAttempt
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-stale",
        billingOfferId: "offer_100gb",
        tier: "100gb",
        stripeCheckoutSessionId: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-current",
        billingOfferId: "offer_100gb",
        tier: "100gb",
        stripeCheckoutSessionId: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
    mocks.checkoutCreate
      .mockResolvedValueOnce({
        id: "cs_stale",
        status: "open",
        expires_at: Math.floor(Date.now() / 1000) + 86_400,
        url: "https://checkout.stripe.com/stale",
      })
      .mockResolvedValueOnce({
        id: "cs_current",
        status: "open",
        expires_at: Math.floor(Date.now() / 1000) + 86_400,
        url: "https://checkout.stripe.com/current",
      });
    mocks.bindSubscriptionCheckoutSession
      .mockResolvedValueOnce("superseded")
      .mockResolvedValueOnce("bound");

    await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.checkoutExpire).toHaveBeenCalledWith("cs_stale");
    expect(mocks.checkoutCreate).toHaveBeenCalledTimes(2);
  });

  it("expires a validated session instead of redirecting it when account deletion wins the bind race", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    mocks.bindSubscriptionCheckoutSession.mockResolvedValue("account-deletion-authorized");
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_1",
      customer: "cus_1",
      mode: "subscription",
      status: "open",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      line_items: {
        data: [{ quantity: 1, price: { id: "price_100" } }],
      },
    });

    const redirectError = await subscribe().catch((error) => error);

    expect(redirectError).toMatchObject({
      message: expect.stringContaining("NEXT_REDIRECT"),
      digest: expect.stringContaining(encodeURIComponent("/dashboard/account/billing")),
    });
    expect(mocks.checkoutRetrieve).toHaveBeenCalledWith("cs_1", {
      expand: ["line_items.data.price"],
    });
    expect(mocks.checkoutExpire).toHaveBeenCalledWith("cs_1");
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).toHaveBeenCalledWith({
      userId: "user-1",
      checkoutKey: "attempt-1",
      stripeCheckoutSessionId: "cs_1",
    });
    expect(mocks.checkoutCreate).toHaveBeenCalledTimes(1);
    expect(redirectError.digest).not.toContain("https://checkout.stripe.com/session");
  });

  it("durably compensates a deletion-raced session that completes during expiry", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    mocks.bindSubscriptionCheckoutSession.mockResolvedValue("account-deletion-authorized");
    const openSession = {
      id: "cs_1",
      customer: "cus_1",
      mode: "subscription",
      status: "open",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      line_items: {
        data: [{ quantity: 1, price: { id: "price_100" } }],
      },
    };
    mocks.checkoutRetrieve.mockResolvedValueOnce(openSession).mockResolvedValueOnce({
      ...openSession,
      status: "complete",
      subscription: "sub_raced",
      invoice: "in_raced",
    });
    mocks.checkoutExpire.mockRejectedValueOnce(new Error("Checkout Session already completed"));
    mocks.subscriptionRetrieve.mockResolvedValue({
      id: "sub_raced",
      customer: "cus_1",
      status: "active",
      latest_invoice: "in_raced",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      items: {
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
      },
    });
    mocks.invoicePaymentList.mockResolvedValue({
      data: [
        {
          id: "ip_raced",
          amount_paid: 500,
          payment: { type: "payment_intent", payment_intent: "pi_raced" },
        },
      ],
      has_more: false,
    });

    const redirectError = await subscribe().catch((error) => error);

    expect(redirectError).toMatchObject({
      message: expect.stringContaining("NEXT_REDIRECT"),
      digest: expect.stringContaining(encodeURIComponent("/dashboard/account/billing")),
    });
    expect(mocks.scheduleBillingRefundAttempt).toHaveBeenCalledWith({
      disposition: "superseded-storage-checkout",
      sourceKey: "cs_1:pi_raced",
      stripeCustomerId: "cus_1",
      stripeCheckoutSessionId: "cs_1",
      stripeSubscriptionId: "sub_raced",
      stripeInvoiceId: "in_raced",
      stripePaymentIntentId: "pi_raced",
      prisma: { transaction: true },
    });
    expect(mocks.subscriptionCancel).toHaveBeenCalledWith(
      "sub_raced",
      { invoice_now: false, prorate: false },
      {
        idempotencyKey: "beutl:superseded-storage-checkout-cancel:cs_1",
      },
    );
    expect(mocks.scheduleBillingRefundAttempt.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.deleteBoundSubscriptionCheckoutAttempt.mock.invocationCallOrder[0],
    );
  });

  it("retains a deletion-raced Checkout when cancellation cannot be recorded", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    mocks.bindSubscriptionCheckoutSession.mockResolvedValue("account-deletion-authorized");
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_1",
      customer: "cus_1",
      mode: "subscription",
      status: "complete",
      subscription: "sub_raced",
      invoice: "in_raced",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      line_items: {
        data: [{ quantity: 1, price: { id: "price_100" } }],
      },
    });
    mocks.subscriptionRetrieve.mockResolvedValue({
      id: "sub_raced",
      customer: "cus_1",
      status: "active",
      latest_invoice: "in_raced",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      items: {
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
      },
    });
    mocks.invoicePaymentList.mockResolvedValue({
      data: [
        {
          id: "ip_raced",
          amount_paid: 500,
          payment: { type: "payment_intent", payment_intent: "pi_raced" },
        },
      ],
      has_more: false,
    });
    mocks.recordBillingRefundCancellation.mockResolvedValue(false);

    const redirectError = await subscribe().catch((error) => error);

    expect(redirectError).toMatchObject({
      message: expect.stringContaining("NEXT_REDIRECT"),
      digest: expect.stringContaining(encodeURIComponent("/dashboard/account/billing")),
    });
    expect(mocks.scheduleBillingRefundAttempt).toHaveBeenCalled();
    expect(mocks.subscriptionCancel).toHaveBeenCalledWith(
      "sub_raced",
      { invoice_now: false, prorate: false },
      {
        idempotencyKey: "beutl:superseded-storage-checkout-cancel:cs_1",
      },
    );
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).not.toHaveBeenCalled();
  });

  it("retains a deletion-raced Checkout when Stripe cancellation remains active", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    mocks.bindSubscriptionCheckoutSession.mockResolvedValue("account-deletion-authorized");
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_1",
      customer: "cus_1",
      mode: "subscription",
      status: "complete",
      subscription: "sub_raced",
      invoice: "in_raced",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      line_items: {
        data: [{ quantity: 1, price: { id: "price_100" } }],
      },
    });
    mocks.subscriptionRetrieve.mockResolvedValue({
      id: "sub_raced",
      customer: "cus_1",
      status: "active",
      latest_invoice: "in_raced",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
        tier: "100gb",
      },
      items: {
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
      },
    });
    mocks.subscriptionCancel.mockResolvedValue({
      id: "sub_raced",
      status: "active",
    });

    const redirectError = await subscribe().catch((error) => error);

    expect(redirectError).toMatchObject({
      message: expect.stringContaining("NEXT_REDIRECT"),
      digest: expect.stringContaining(encodeURIComponent("/dashboard/account/billing")),
    });
    expect(mocks.recordBillingRefundCancellation).not.toHaveBeenCalled();
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).not.toHaveBeenCalled();
  });

  it("does not create a second checkout for a non-terminal Stripe subscription", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    mocks.subscriptionList.mockResolvedValue({
      data: [
        {
          status: "incomplete",
          items: {
            data: [
              {
                quantity: 1,
                price: {
                  id: "price_100",
                  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
                },
              },
            ],
          },
        },
      ],
    });

    await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it("checks every Stripe subscription page before creating a checkout", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    mocks.subscriptionList
      .mockResolvedValueOnce({
        data: [{ id: "sub_old", status: "canceled", items: { data: [] } }],
        has_more: true,
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: "sub_active",
            status: "active",
            items: {
              data: [
                {
                  quantity: 1,
                  price: {
                    id: "price_100",
                    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
                  },
                },
              ],
            },
          },
        ],
        has_more: false,
      });

    await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.subscriptionList).toHaveBeenNthCalledWith(2, {
      customer: "cus_1",
      status: "all",
      limit: 100,
      starting_after: "sub_old",
    });
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it("lets a user resubscribe after a refund canceled the Stripe subscription", async () => {
    // A refund that cancels the subscription in Stripe can leave the local row
    // on its last non-terminal status when no subscription webhook is replayed.
    mocks.getSubscription.mockResolvedValue({
      status: "active",
      planId: "storage",
      billingOfferId: "offer_100gb",
      tier: "100gb",
      currentPeriodStart: new Date(Date.now() - 86_400_000),
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    });
    mocks.subscriptionList.mockResolvedValue({
      data: [
        {
          id: "sub_refunded",
          status: "canceled",
          items: {
            data: [
              {
                quantity: 1,
                price: {
                  id: "price_100",
                  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
                },
              },
            ],
          },
        },
      ],
      has_more: false,
    });

    await expect(subscribe()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.checkoutCreate).toHaveBeenCalledTimes(1);
  });

  it("does not replace an open bound checkout whose ownership metadata mismatches", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    mocks.getOrCreateSubscriptionCheckoutAttempt
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-old",
        billingOfferId: "offer_100gb",
        tier: "100gb",
        stripeCheckoutSessionId: "cs_unowned",
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-new",
        billingOfferId: "offer_100gb",
        tier: "100gb",
        stripeCheckoutSessionId: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_unowned",
      customer: "cus_1",
      status: "open",
      url: "https://checkout.stripe.com/unowned",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "another-user",
      },
    });

    await expect(subscribe()).rejects.toThrow(
      "failed validation before its Stripe state was safely resolved",
    );

    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).not.toHaveBeenCalled();
    expect(mocks.checkoutExpire).not.toHaveBeenCalled();
    expect(mocks.subscriptionCancel).not.toHaveBeenCalled();
    expect(mocks.scheduleBillingRefundAttempt).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it("rejects a portal configuration that permits subscription price switching", async () => {
    mocks.portalConfigurationRetrieve.mockResolvedValue({
      id: "bpc_unsafe",
      active: true,
      features: {
        subscription_cancel: { enabled: true, mode: "at_period_end" },
        subscription_update: { enabled: true },
        payment_method_update: { enabled: true },
      },
    });

    await expect(createPaymentMethodPortalLink()).rejects.toThrow("disable subscription switching");
    expect(mocks.portalCreate).not.toHaveBeenCalled();
  });

  it("opens the payment method update flow for the owned customer", async () => {
    mocks.portalConfigurationRetrieve.mockResolvedValue({
      id: "bpc_safe",
      active: true,
      features: {
        subscription_cancel: { enabled: true, mode: "at_period_end" },
        subscription_update: { enabled: false },
        payment_method_update: { enabled: true },
      },
    });
    mocks.createOrRetrieveOwnedCustomerId.mockResolvedValue("cus_remediated");
    mocks.portalCreate.mockResolvedValue({
      url: "https://billing.stripe.com/payment-method",
    });

    await expect(createPaymentMethodPortalLink()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.portalCreate).toHaveBeenCalledWith({
      customer: "cus_remediated",
      configuration: "bpc_safe",
      // The deep link drops the customer straight into the card form instead of
      // the portal home, where the button's label would be a lie.
      flow_data: {
        type: "payment_method_update",
        after_completion: {
          type: "redirect",
          redirect: {
            return_url: "https://beutl.example/dashboard/account/billing?portal=returned",
          },
        },
      },
      return_url: "https://beutl.example/dashboard/account/billing?portal=returned",
    });
  });

  it("rejects a portal configuration that does not allow payment method updates", async () => {
    mocks.portalConfigurationRetrieve.mockResolvedValue({
      id: "bpc_no_pm",
      active: true,
      features: {
        subscription_cancel: { enabled: true, mode: "at_period_end" },
        subscription_update: { enabled: false },
        payment_method_update: { enabled: false },
      },
    });

    await expect(createPaymentMethodPortalLink()).rejects.toThrow(
      "must allow payment method updates",
    );
    expect(mocks.portalCreate).not.toHaveBeenCalled();
  });
});
