import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  bindSubscriptionCheckoutSession: vi.fn(),
  deleteBoundSubscriptionCheckoutAttempt: vi.fn(),
  findSubscriptionCheckoutAttemptBySessionId: vi.fn(),
  getOrCreateSubscriptionCheckoutAttempt: vi.fn(),
  getSubscription: vi.fn(),
  reconcileSubscriptionObservation: vi.fn(),
  setSubscriptionCheckoutAttemptParams: vi.fn(),
  checkoutCreate: vi.fn(),
  checkoutExpire: vi.fn(),
  checkoutList: vi.fn(),
  checkoutRetrieve: vi.fn(),
  pricesRetrieve: vi.fn(),
  portalCreate: vi.fn(),
  portalConfigurationRetrieve: vi.fn(),
  invoicePaymentList: vi.fn(),
  subscriptionCancel: vi.fn(),
  subscriptionList: vi.fn(),
  subscriptionRetrieve: vi.fn(),
  subscriptionUpdate: vi.fn(),
  activateBillingOffer: vi.fn(),
  registerHistoricalBillingOffer: vi.fn(),
  findBillingOfferById: vi.fn(),
  findBillingOfferByStripePriceId: vi.fn(),
  findCustomerByUserId: vi.fn(),
  findStripeCustomerOwnershipByStripeId: vi.fn(),
  sumFileSizeByUserId: vi.fn(),
  sumStorageUploadSizeByUserId: vi.fn(),
  recordBillingRefundCancellation: vi.fn(),
  scheduleBillingRefundAttempt: vi.fn(),
  startRetryableTransaction: vi.fn(),
  createOrRetrieveOwnedCustomerId: vi.fn(),
  throwIfUnauth: vi.fn(),
}));

vi.mock("@/lib/auth-guard", () => ({ throwIfUnauth: mocks.throwIfUnauth }));
vi.mock("@/lib/stripe/customer", () => ({
  createOrRetrieveOwnedCustomerId: mocks.createOrRetrieveOwnedCustomerId,
}));
vi.mock("@/lib/stripe/config", () => ({
  createStripe: () => ({
    checkout: {
      sessions: {
        create: mocks.checkoutCreate,
        expire: mocks.checkoutExpire,
        list: mocks.checkoutList,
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
      update: mocks.subscriptionUpdate,
    },
    prices: { retrieve: mocks.pricesRetrieve },
  }),
}));
vi.mock("@beutl/db", () => ({
  activateBillingOffer: mocks.activateBillingOffer,
  registerHistoricalBillingOffer: mocks.registerHistoricalBillingOffer,
  findBillingOfferById: mocks.findBillingOfferById,
  findBillingOfferByStripePriceId: mocks.findBillingOfferByStripePriceId,
  getOrCreateSubscriptionCheckoutAttempt: mocks.getOrCreateSubscriptionCheckoutAttempt,
  setSubscriptionCheckoutAttemptParams: mocks.setSubscriptionCheckoutAttemptParams,
  bindSubscriptionCheckoutSession: mocks.bindSubscriptionCheckoutSession,
  deleteBoundSubscriptionCheckoutAttempt: mocks.deleteBoundSubscriptionCheckoutAttempt,
  findSubscriptionCheckoutAttemptBySessionId: mocks.findSubscriptionCheckoutAttemptBySessionId,
  findCustomerByUserId: mocks.findCustomerByUserId,
  findStripeCustomerOwnershipByStripeId: mocks.findStripeCustomerOwnershipByStripeId,
  getSubscription: mocks.getSubscription,
  reconcileSubscriptionObservation: mocks.reconcileSubscriptionObservation,
  sumFileSizeByUserId: mocks.sumFileSizeByUserId,
  sumStorageUploadSizeByUserId: mocks.sumStorageUploadSizeByUserId,
  recordBillingRefundCancellation: mocks.recordBillingRefundCancellation,
  scheduleBillingRefundAttempt: mocks.scheduleBillingRefundAttempt,
  startRetryableTransaction: mocks.startRetryableTransaction,
}));

import {
  changeStorageTier,
  createStorageCancelPortalLink,
  createStorageCheckout,
} from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/billing/storage-actions";

const OWNER = { beutlApplication: "beutl-web", beutlUserId: "user-1" };
const GIB = 1024 * 1024 * 1024;
const PRICE_BY_TIER: Record<string, string> = {
  "100gb": "price_100",
  "200gb": "price_200",
  "1tb": "price_1tb",
};
const TIER_BY_PRICE = Object.fromEntries(
  Object.entries(PRICE_BY_TIER).map(([tier, price]) => [price, tier]),
);

function offerFor(priceId: string) {
  const tier = TIER_BY_PRICE[priceId];
  return {
    id: `offer_${tier}`,
    kind: "storage",
    stripePriceId: priceId,
    stripeProductId: `prod_${tier}`,
    unitAmount: 500,
    currency: "usd",
    creditAmount: null,
    recurringInterval: "month",
    recurringIntervalCount: 1,
    tier: tier,
    checkoutEnabled: true,
  };
}

function stripePrice(priceId: string) {
  return {
    id: priceId,
    active: true,
    type: "recurring",
    unit_amount: 500,
    currency: "usd",
    product: `prod_${TIER_BY_PRICE[priceId]}`,
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  };
}

function stripeSubscription(priceId: string, overrides: Record<string, unknown> = {}) {
  const tier = TIER_BY_PRICE[priceId];
  return {
    id: "sub_storage",
    status: "active",
    customer: "cus_1",
    created: 1_700_000_000,
    cancel_at_period_end: false,
    cancel_at: null,
    metadata: { ...OWNER, planId: "storage", billingOfferId: `offer_${tier}`, tier: tier },
    items: {
      data: [
        {
          id: "si_1",
          quantity: 1,
          current_period_start: 1_700_000_000,
          current_period_end: 1_702_592_000,
          price: stripePrice(priceId),
        },
      ],
    },
    ...overrides,
  };
}

function formWith(tier: string): FormData {
  const form = new FormData();
  form.set("tier", tier);
  return form;
}

describe("storage plan checkout actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PUBLIC_ORIGIN = "https://beutl.example";
    process.env.STRIPE_STORAGE_PRICE_ID_100GB = "price_100";
    process.env.STRIPE_STORAGE_PRICE_ID_200GB = "price_200";
    process.env.STRIPE_STORAGE_PRICE_ID_1TB = "price_1tb";
    process.env.STRIPE_STORAGE_HISTORICAL_OFFERS = "";
    process.env.STRIPE_BILLING_PORTAL_CONFIGURATION_ID = "bpc_safe";
    mocks.throwIfUnauth.mockResolvedValue({ user: { id: "user-1", email: "user@example.com" } });
    mocks.createOrRetrieveOwnedCustomerId.mockResolvedValue("cus_1");
    mocks.pricesRetrieve.mockImplementation(async (priceId: string) => stripePrice(priceId));
    mocks.activateBillingOffer.mockImplementation(async ({ terms }) => ({
      ...terms,
      id: `offer_${terms.tier}`,
      checkoutEnabled: true,
    }));
    mocks.findBillingOfferById.mockImplementation(async ({ id }) =>
      offerFor(PRICE_BY_TIER[id.replace("offer_", "")]),
    );
    mocks.findBillingOfferByStripePriceId.mockImplementation(async ({ stripePriceId }) =>
      TIER_BY_PRICE[stripePriceId] ? offerFor(stripePriceId) : null,
    );
    mocks.subscriptionList.mockResolvedValue({ data: [], has_more: false });
    mocks.invoicePaymentList.mockResolvedValue({ data: [], has_more: false });
    mocks.getOrCreateSubscriptionCheckoutAttempt.mockResolvedValue({
      userId: "user-1",
      checkoutKey: "attempt-1",
      billingOfferId: "offer_100gb",
      tier: "100gb",
      stripeCheckoutSessionId: null,
      paramsJson: null,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    mocks.setSubscriptionCheckoutAttemptParams.mockResolvedValue({ count: 1 });
    mocks.bindSubscriptionCheckoutSession.mockResolvedValue("bound");
    mocks.deleteBoundSubscriptionCheckoutAttempt.mockResolvedValue(true);
    mocks.checkoutCreate.mockResolvedValue({
      id: "cs_storage",
      mode: "subscription",
      status: "open",
      customer: "cus_1",
      allow_promotion_codes: true,
      expires_at: Math.floor(Date.now() / 1000) + 86_400,
      url: "https://checkout.stripe.com/storage",
    });
    mocks.checkoutExpire.mockResolvedValue({ id: "cs_old", status: "expired" });
    mocks.portalConfigurationRetrieve.mockResolvedValue({
      id: "bpc_safe",
      active: true,
      features: {
        subscription_cancel: { enabled: true, mode: "at_period_end" },
        subscription_update: { enabled: false },
      },
    });
    mocks.portalCreate.mockResolvedValue({ url: "https://billing.stripe.com/portal" });
    mocks.findCustomerByUserId.mockResolvedValue({
      userId: "user-1",
      stripeId: "cus_1",
      ownership: {
        stripeId: "cus_1",
        userId: "user-1",
        migrationCohort: null,
        verifiedAt: new Date(),
      },
    });
    mocks.reconcileSubscriptionObservation.mockResolvedValue({ applied: true, subscription: null });
    mocks.sumFileSizeByUserId.mockResolvedValue(BigInt(0));
    mocks.sumStorageUploadSizeByUserId.mockResolvedValue(BigInt(0));
    mocks.startRetryableTransaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => await callback({}),
    );
  });

  it("creates a storage Checkout with the plan and tier in both metadata sets", async () => {
    await expect(createStorageCheckout(formWith("100gb"))).rejects.toThrow("NEXT_REDIRECT");

    const expectedMetadata = {
      ...OWNER,
      planId: "storage",
      billingOfferId: "offer_100gb",
      tier: "100gb",
    };
    expect(mocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "subscription",
        customer: "cus_1",
        line_items: [{ price: "price_100", quantity: 1 }],
        metadata: expectedMetadata,
        subscription_data: { metadata: expectedMetadata },
        success_url:
          "https://beutl.example/dashboard/account/billing?checkout=storage-success&session_id={CHECKOUT_SESSION_ID}",
      }),
      { idempotencyKey: "storage-checkout:attempt-1" },
    );
    expect(mocks.getOrCreateSubscriptionCheckoutAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ tier: "100gb", billingOfferId: "offer_100gb" }),
    );
    expect(mocks.bindSubscriptionCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutKey: "attempt-1", stripeCheckoutSessionId: "cs_storage" }),
    );
  });

  it("refuses a tier whose Price is not configured before touching Stripe", async () => {
    delete process.env.STRIPE_STORAGE_PRICE_ID_1TB;
    await expect(createStorageCheckout(formWith("1tb"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.pricesRetrieve).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it("answers an archived Price with the unavailable notice, not an error", async () => {
    // The Price was archived in Stripe after the page was rendered.
    mocks.pricesRetrieve.mockImplementation(async (priceId: string) => ({
      ...stripePrice(priceId),
      active: priceId !== "price_1tb",
    }));
    await expect(createStorageCheckout(formWith("1tb"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.activateBillingOffer).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();

    mocks.pricesRetrieve.mockRejectedValue({ statusCode: 404, code: "resource_missing" });
    await expect(createStorageCheckout(formWith("100gb"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();

    // Anything else Stripe says is still an error, not a notice.
    mocks.pricesRetrieve.mockRejectedValue(new Error("Stripe unreachable"));
    await expect(createStorageCheckout(formWith("100gb"))).rejects.toThrow("Stripe unreachable");
  });

  it("treats a metered Price as unavailable", async () => {
    mocks.pricesRetrieve.mockImplementation(async (priceId: string) => ({
      ...stripePrice(priceId),
      recurring: { interval: "month", interval_count: 1, usage_type: "metered" },
    }));
    await expect(createStorageCheckout(formWith("100gb"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.activateBillingOffer).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it("rejects an unknown tier before touching Stripe", async () => {
    await expect(createStorageCheckout(formWith("5tb"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.pricesRetrieve).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it("is blocked by any live storage subscription but not by AI Pro", async () => {
    mocks.subscriptionList.mockResolvedValue({
      data: [stripeSubscription("price_1tb", { id: "sub_other_tier" })],
      has_more: false,
    });
    await expect(createStorageCheckout(formWith("100gb"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();

    mocks.subscriptionList.mockResolvedValue({
      data: [
        {
          id: "sub_pro",
          status: "active",
          items: {
            data: [
              {
                quantity: 1,
                price: {
                  id: "price_pro",
                  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
                },
              },
            ],
          },
        },
      ],
      has_more: false,
    });
    await expect(createStorageCheckout(formWith("100gb"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.checkoutCreate).toHaveBeenCalledTimes(1);
  });

  it("expires a bound Session for another tier instead of reusing it", async () => {
    mocks.getOrCreateSubscriptionCheckoutAttempt
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-old",
        billingOfferId: "offer_100gb",
        tier: "100gb",
        stripeCheckoutSessionId: "cs_old",
        paramsJson: JSON.stringify({ allow_promotion_codes: true }),
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .mockResolvedValueOnce({
        userId: "user-1",
        checkoutKey: "attempt-new",
        billingOfferId: "offer_200gb",
        tier: "200gb",
        stripeCheckoutSessionId: null,
        paramsJson: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_old",
      mode: "subscription",
      status: "open",
      customer: "cus_1",
      url: "https://checkout.stripe.com/old",
      metadata: { ...OWNER, planId: "storage", billingOfferId: "offer_100gb", tier: "100gb" },
      line_items: { data: [{ quantity: 1, price: { id: "price_100" } }] },
    });

    await expect(createStorageCheckout(formWith("200gb"))).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.checkoutExpire).toHaveBeenCalledWith("cs_old");
    expect(mocks.deleteBoundSubscriptionCheckoutAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutKey: "attempt-old", stripeCheckoutSessionId: "cs_old" }),
    );
    expect(mocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({ line_items: [{ price: "price_200", quantity: 1 }] }),
      { idempotencyKey: "storage-checkout:attempt-new" },
    );
  });

  it("reuses an open bound Session for the same tier", async () => {
    mocks.getOrCreateSubscriptionCheckoutAttempt.mockResolvedValue({
      userId: "user-1",
      checkoutKey: "attempt-old",
      billingOfferId: "offer_100gb",
      tier: "100gb",
      stripeCheckoutSessionId: "cs_old",
      paramsJson: JSON.stringify({ allow_promotion_codes: true }),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    mocks.checkoutRetrieve.mockResolvedValue({
      id: "cs_old",
      mode: "subscription",
      status: "open",
      customer: "cus_1",
      url: "https://checkout.stripe.com/old",
      metadata: { ...OWNER, planId: "storage", billingOfferId: "offer_100gb", tier: "100gb" },
      line_items: { data: [{ quantity: 1, price: { id: "price_100" } }] },
    });

    await expect(createStorageCheckout(formWith("100gb"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.checkoutExpire).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  describe("changing the tier", () => {
    // Stripe as the tests see it: the item's Price after the last update.
    let remotePrice = "price_100";

    beforeEach(() => {
      remotePrice = "price_100";
      mocks.subscriptionRetrieve.mockImplementation(async () => stripeSubscription(remotePrice));
      mocks.subscriptionUpdate.mockImplementation(
        async (_id: string, params: { items: { price: string }[] }) => {
          remotePrice = params.items[0].price;
          return stripeSubscription(remotePrice);
        },
      );
      mocks.getSubscription.mockResolvedValue({
        userId: "user-1",
        stripeSubscriptionId: "sub_storage",
        status: "active",
        planId: "storage",
        tier: "100gb",
        billingOfferId: "offer_100gb",
        stripeEventCreatedAt: new Date(80_000),
        currentPeriodStart: new Date(100_000),
        currentPeriodEnd: new Date(200_000),
        cancelAt: null,
        cancelAtPeriodEnd: false,
        entitlementHeld: false,
      });
    });

    it("switches the item, invoices the difference now, and records the new tier", async () => {
      await expect(changeStorageTier(formWith("1tb"))).rejects.toThrow("NEXT_REDIRECT");

      expect(mocks.subscriptionUpdate).toHaveBeenCalledWith(
        "sub_storage",
        expect.objectContaining({
          items: [{ id: "si_1", price: "price_1tb", quantity: 1 }],
          proration_behavior: "always_invoice",
          payment_behavior: "error_if_incomplete",
          metadata: { ...OWNER, planId: "storage", billingOfferId: "offer_1tb", tier: "1tb" },
        }),
        expect.objectContaining({
          idempotencyKey: expect.stringMatching(
            /^storage-tier-change:sub_storage:price_100:price_1tb:/,
          ),
        }),
      );
      expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
        expect.objectContaining({
          stripeSubscriptionId: "sub_storage",
          tier: "1tb",
          billingOfferId: "offer_1tb",
          stripeEventCreatedAt: new Date(80_000),
          replaceExistingSubscription: false,
        }),
      );
    });

    it("records the tier Stripe ended on, not the one this call asked for", async () => {
      // Another change landed between this update and its persistence, so the
      // canonical read returns 200 GB although this call asked for 1 TB.
      mocks.subscriptionUpdate.mockImplementation(async () => {
        remotePrice = "price_200";
        return stripeSubscription("price_1tb");
      });

      await expect(changeStorageTier(formWith("1tb"))).rejects.toThrow("NEXT_REDIRECT");

      expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
        expect.objectContaining({ tier: "200gb", billingOfferId: "offer_200gb" }),
      );
      expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalledWith(
        expect.objectContaining({ tier: "1tb" }),
      );
    });

    it("uses a fresh idempotency key for every change", async () => {
      await expect(changeStorageTier(formWith("1tb"))).rejects.toThrow("NEXT_REDIRECT");
      // Back on the small tier, the same change is asked for again.
      remotePrice = "price_100";
      await expect(changeStorageTier(formWith("1tb"))).rejects.toThrow("NEXT_REDIRECT");
      const keys = mocks.subscriptionUpdate.mock.calls.map((call) => call[2].idempotencyKey);
      expect(new Set(keys).size).toBe(2);
    });

    it("does nothing when the tier is unchanged", async () => {
      await expect(changeStorageTier(formWith("100gb"))).rejects.toThrow("NEXT_REDIRECT");
      expect(mocks.subscriptionUpdate).not.toHaveBeenCalled();
      expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
    });

    it("refuses a downgrade below the current usage", async () => {
      mocks.getSubscription.mockResolvedValue({
        userId: "user-1",
        stripeSubscriptionId: "sub_storage",
        status: "active",
        planId: "storage",
        tier: "1tb",
        billingOfferId: "offer_1tb",
        stripeEventCreatedAt: new Date(80_000),
        currentPeriodStart: new Date(100_000),
        currentPeriodEnd: new Date(200_000),
        cancelAt: null,
        cancelAtPeriodEnd: false,
        entitlementHeld: false,
      });
      remotePrice = "price_1tb";
      mocks.sumFileSizeByUserId.mockResolvedValue(BigInt(150 * GIB));

      await expect(changeStorageTier(formWith("100gb"))).rejects.toThrow("NEXT_REDIRECT");
      expect(mocks.subscriptionUpdate).not.toHaveBeenCalled();
    });

    it("counts uploads still in flight against the smaller tier", async () => {
      const oneTerabyte = {
        userId: "user-1",
        stripeSubscriptionId: "sub_storage",
        status: "active",
        planId: "storage",
        tier: "1tb",
        billingOfferId: "offer_1tb",
        stripeEventCreatedAt: new Date(80_000),
        currentPeriodStart: new Date(100_000),
        currentPeriodEnd: new Date(200_000),
        cancelAt: null,
        cancelAtPeriodEnd: false,
        entitlementHeld: false,
      };
      mocks.getSubscription.mockResolvedValue(oneTerabyte);
      remotePrice = "price_1tb";
      // 60 GiB stored and 50 GiB reserved by an upload in progress do not fit
      // in 100 GiB, even though the stored files alone would.
      mocks.sumFileSizeByUserId.mockResolvedValue(BigInt(60 * GIB));
      mocks.sumStorageUploadSizeByUserId.mockResolvedValue(BigInt(50 * GIB));

      await expect(changeStorageTier(formWith("100gb"))).rejects.toThrow("NEXT_REDIRECT");
      expect(mocks.subscriptionUpdate).not.toHaveBeenCalled();

      mocks.sumStorageUploadSizeByUserId.mockResolvedValue(BigInt(30 * GIB));
      await expect(changeStorageTier(formWith("100gb"))).rejects.toThrow("NEXT_REDIRECT");
      expect(mocks.subscriptionUpdate).toHaveBeenCalledTimes(1);
    });

    it("leaves the local row alone when Stripe declines the proration charge", async () => {
      mocks.subscriptionUpdate.mockRejectedValue(
        Object.assign(new Error("Your card was declined."), {
          statusCode: 402,
          code: "card_declined",
        }),
      );
      await expect(changeStorageTier(formWith("1tb"))).rejects.toThrow("NEXT_REDIRECT");
      expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
    });

    it("refuses a subscription that is not the user's or not active", async () => {
      mocks.subscriptionRetrieve.mockResolvedValue(
        stripeSubscription("price_100", { status: "past_due" }),
      );
      await expect(changeStorageTier(formWith("1tb"))).rejects.toThrow("NEXT_REDIRECT");
      mocks.subscriptionRetrieve.mockResolvedValue(
        stripeSubscription("price_100", { customer: "cus_other" }),
      );
      await expect(changeStorageTier(formWith("1tb"))).rejects.toThrow("NEXT_REDIRECT");
      mocks.subscriptionRetrieve.mockResolvedValue(
        stripeSubscription("price_100", { metadata: { ...OWNER, planId: "pro" } }),
      );
      await expect(changeStorageTier(formWith("1tb"))).rejects.toThrow("NEXT_REDIRECT");
      expect(mocks.subscriptionUpdate).not.toHaveBeenCalled();
    });
  });

  it("opens the portal's cancel flow for the stored storage subscription", async () => {
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_storage",
      status: "active",
    });
    mocks.subscriptionRetrieve.mockResolvedValue(stripeSubscription("price_100"));
    await expect(createStorageCancelPortalLink()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.subscriptionRetrieve).toHaveBeenCalledExactlyOnceWith("sub_storage");
    expect(mocks.portalCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: "cus_1",
        configuration: "bpc_safe",
        flow_data: expect.objectContaining({
          type: "subscription_cancel",
          subscription_cancel: { subscription: "sub_storage" },
        }),
      }),
    );
  });

  it.each([
    { storedCancellation: true, remote: { cancel_at_period_end: true } },
    { storedCancellation: true, remote: { cancel_at: 1_702_592_000 } },
    { storedCancellation: false, remote: { cancel_at_period_end: true } },
    { storedCancellation: false, remote: { cancel_at: 1_702_592_000 } },
    { storedCancellation: false, remote: { status: "canceled" } },
    { storedCancellation: false, remote: { status: "incomplete_expired" } },
  ])("opens portal management after cancellation: %j", async ({ storedCancellation, remote }) => {
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_storage",
      status: "active",
      cancelAtPeriodEnd: storedCancellation,
    });
    mocks.subscriptionRetrieve.mockResolvedValue(stripeSubscription("price_100", remote));
    mocks.portalCreate.mockImplementation(async (params) => {
      if (params.flow_data?.type === "subscription_cancel") {
        throw new Error("Subscription is already scheduled for cancellation");
      }
      return { url: "https://billing.stripe.com/portal" };
    });

    await expect(createStorageCancelPortalLink()).rejects.toMatchObject({
      digest: `NEXT_REDIRECT;;${encodeURIComponent("https://billing.stripe.com/portal")}`,
    });
    expect(mocks.portalCreate).toHaveBeenCalledExactlyOnceWith({
      customer: "cus_1",
      configuration: "bpc_safe",
      return_url: "https://beutl.example/dashboard/account/billing?portal=returned",
    });
    expect(mocks.subscriptionCancel).not.toHaveBeenCalled();
    expect(mocks.subscriptionUpdate).not.toHaveBeenCalled();
  });

  it("uses the cancel flow again when Stripe has resumed a scheduled cancellation", async () => {
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_storage",
      status: "active",
      cancelAtPeriodEnd: true,
    });
    mocks.subscriptionRetrieve.mockResolvedValue(stripeSubscription("price_100"));

    await expect(createStorageCancelPortalLink()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.portalCreate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        flow_data: expect.objectContaining({
          type: "subscription_cancel",
          subscription_cancel: { subscription: "sub_storage" },
        }),
      }),
    );
  });

  it.each([
    { customer: "cus_other" },
    { metadata: { ...OWNER, beutlUserId: "user-2", planId: "storage" } },
    { metadata: { ...OWNER, planId: "pro" } },
  ])("does not open a cancel flow for a mismatched subscription: %j", async (remote) => {
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_storage",
      status: "active",
    });
    mocks.subscriptionRetrieve.mockResolvedValue(stripeSubscription("price_100", remote));

    await expect(createStorageCancelPortalLink()).rejects.toMatchObject({
      digest: `NEXT_REDIRECT;;${encodeURIComponent("/dashboard/account/billing")}`,
    });
    expect(mocks.portalCreate).not.toHaveBeenCalled();
  });

  it("reconciles a missing subscription before returning to billing", async () => {
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_storage",
      status: "active",
      planId: "storage",
      stripeEventCreatedAt: new Date(80_000),
    });
    mocks.subscriptionRetrieve.mockRejectedValue({ statusCode: 404, code: "resource_missing" });

    await expect(createStorageCancelPortalLink()).rejects.toMatchObject({
      digest: `NEXT_REDIRECT;;${encodeURIComponent("/dashboard/account/billing")}`,
    });
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        userId: "user-1",
        stripeSubscriptionId: "sub_storage",
        status: "canceled",
        planId: "storage",
        cancelAtPeriodEnd: false,
        cancelAt: null,
        stripeEventId: "sync:sub_storage:missing",
        stripeEventCreatedAt: new Date(80_000),
        stripeCanonicalObservedAt: expect.any(Date),
        replaceExistingSubscription: false,
      }),
    );
    expect(mocks.portalCreate).not.toHaveBeenCalled();
  });

  it.each([
    { cancel_at_period_end: true },
    { cancel_at: 1_702_592_000 },
    { status: "canceled" },
    { status: "incomplete_expired" },
  ])(
    "retries portal management when cancellation races with session creation: %j",
    async (remote) => {
      mocks.getSubscription.mockResolvedValue({
        userId: "user-1",
        stripeSubscriptionId: "sub_storage",
        status: "active",
      });
      mocks.subscriptionRetrieve
        .mockResolvedValueOnce(stripeSubscription("price_100"))
        .mockResolvedValueOnce(stripeSubscription("price_100", remote));
      mocks.portalCreate.mockRejectedValueOnce(
        new Error("Subscription is already scheduled for cancellation"),
      );

      await expect(createStorageCancelPortalLink()).rejects.toMatchObject({
        digest: `NEXT_REDIRECT;;${encodeURIComponent("https://billing.stripe.com/portal")}`,
      });
      expect(mocks.subscriptionRetrieve).toHaveBeenCalledTimes(2);
      expect(mocks.portalCreate).toHaveBeenCalledTimes(2);
      expect(mocks.portalCreate).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          flow_data: expect.objectContaining({ type: "subscription_cancel" }),
        }),
      );
      expect(mocks.portalCreate).toHaveBeenNthCalledWith(2, {
        customer: "cus_1",
        configuration: "bpc_safe",
        return_url: "https://beutl.example/dashboard/account/billing?portal=returned",
      });
      expect(mocks.subscriptionCancel).not.toHaveBeenCalled();
      expect(mocks.subscriptionUpdate).not.toHaveBeenCalled();
    },
  );

  describe("portal session creation failures", () => {
    const portalError = new Error("Portal session creation failed");

    beforeEach(() => {
      mocks.getSubscription.mockResolvedValue({
        userId: "user-1",
        stripeSubscriptionId: "sub_storage",
        status: "active",
      });
      mocks.subscriptionRetrieve.mockResolvedValue(stripeSubscription("price_100"));
      mocks.portalCreate.mockRejectedValue(portalError);
    });

    it.each([
      {},
      { cancel_at: 1_702_592_000, customer: "cus_other" },
      {
        cancel_at: 1_702_592_000,
        metadata: { ...OWNER, beutlUserId: "user-2", planId: "storage" },
      },
      { status: "canceled", metadata: { ...OWNER, planId: "pro" } },
    ])("preserves the error without an owned cancellation on re-read: %j", async (remote) => {
      mocks.subscriptionRetrieve
        .mockResolvedValueOnce(stripeSubscription("price_100"))
        .mockResolvedValueOnce(stripeSubscription("price_100", remote));

      await expect(createStorageCancelPortalLink()).rejects.toBe(portalError);
      expect(mocks.subscriptionRetrieve).toHaveBeenCalledTimes(2);
      expect(mocks.portalCreate).toHaveBeenCalledTimes(1);
    });

    it("preserves the session error when the follow-up read fails", async () => {
      mocks.subscriptionRetrieve
        .mockResolvedValueOnce(stripeSubscription("price_100"))
        .mockRejectedValueOnce(new Error("Stripe read failed"));

      await expect(createStorageCancelPortalLink()).rejects.toBe(portalError);
      expect(mocks.subscriptionRetrieve).toHaveBeenCalledTimes(2);
      expect(mocks.portalCreate).toHaveBeenCalledTimes(1);
    });

    it("does not retry a failed management session", async () => {
      mocks.subscriptionRetrieve.mockResolvedValue(
        stripeSubscription("price_100", { cancel_at: 1_702_592_000 }),
      );

      await expect(createStorageCancelPortalLink()).rejects.toBe(portalError);
      expect(mocks.subscriptionRetrieve).toHaveBeenCalledTimes(1);
      expect(mocks.portalCreate).toHaveBeenCalledTimes(1);
    });

    it("propagates a failed management retry without retrying again", async () => {
      const retryError = new Error("Management session creation failed");
      mocks.subscriptionRetrieve
        .mockResolvedValueOnce(stripeSubscription("price_100"))
        .mockResolvedValueOnce(stripeSubscription("price_100", { cancel_at_period_end: true }));
      mocks.portalCreate.mockRejectedValueOnce(portalError).mockRejectedValueOnce(retryError);

      await expect(createStorageCancelPortalLink()).rejects.toBe(retryError);
      expect(mocks.subscriptionRetrieve).toHaveBeenCalledTimes(2);
      expect(mocks.portalCreate).toHaveBeenCalledTimes(2);
    });
  });

  it("propagates Stripe read failures instead of assuming cancellation is available", async () => {
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_storage",
      status: "active",
    });
    const error = new Error("Stripe is unavailable");
    mocks.subscriptionRetrieve.mockRejectedValue(error);

    await expect(createStorageCancelPortalLink()).rejects.toBe(error);
    expect(mocks.portalCreate).not.toHaveBeenCalled();
  });

  it.each([null, "canceled", "incomplete_expired"])(
    "does not open the portal with a terminal or absent stored subscription: %s",
    async (status) => {
      mocks.getSubscription.mockResolvedValue(
        status === null
          ? null
          : {
              userId: "user-1",
              stripeSubscriptionId: "sub_storage",
              status,
            },
      );
      await expect(createStorageCancelPortalLink()).rejects.toMatchObject({
        digest: `NEXT_REDIRECT;;${encodeURIComponent("/dashboard/account/billing")}`,
      });
      expect(mocks.subscriptionRetrieve).not.toHaveBeenCalled();
      expect(mocks.portalCreate).not.toHaveBeenCalled();
    },
  );
});
