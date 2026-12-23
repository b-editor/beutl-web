import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  getSubscription: vi.fn(),
  reconcileSubscriptionObservation: vi.fn(),
  findCustomerByUserId: vi.fn(),
  findBillingOfferByStripePriceId: vi.fn(),
  registerHistoricalBillingOffer: vi.fn(),
  activateBillingOffer: vi.fn(),
  retrieveSubscription: vi.fn(),
  retrievePrice: vi.fn(),
}));

vi.mock("@/lib/stripe/config", () => ({
  createStripe: () => ({
    subscriptions: { retrieve: mocks.retrieveSubscription },
    prices: { retrieve: mocks.retrievePrice },
  }),
}));
vi.mock("@beutl/db", () => ({
  activateBillingOffer: mocks.activateBillingOffer,
  findBillingOfferByStripePriceId: mocks.findBillingOfferByStripePriceId,
  findCustomerByUserId: mocks.findCustomerByUserId,
  getSubscription: mocks.getSubscription,
  reconcileSubscriptionObservation: mocks.reconcileSubscriptionObservation,
  registerHistoricalBillingOffer: mocks.registerHistoricalBillingOffer,
}));

import { syncSubscriptionFromStripe } from "../../apps/web/src/lib/stripe/subscription-sync";

const syncStorageSubscriptionFromStripe = (userId: string) =>
  syncSubscriptionFromStripe(userId, "storage");

const OWNER = { beutlApplication: "beutl-web", beutlUserId: "user-1" };

function stored(overrides: Record<string, unknown> = {}) {
  return {
    userId: "user-1",
    stripeSubscriptionId: "sub_storage",
    status: "active",
    planId: "storage",
    tier: "100gb",
    cancelAtPeriodEnd: false,
    cancelAt: null,
    billingOfferId: "offer_100gb",
    stripeEventCreatedAt: new Date(80_000),
    currentPeriodStart: new Date(100_000),
    currentPeriodEnd: new Date(200_000),
    ...overrides,
  };
}

function remote(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_storage",
    status: "active",
    customer: "cus_1",
    created: 50,
    cancel_at_period_end: false,
    cancel_at: null,
    metadata: { ...OWNER, planId: "storage", billingOfferId: "offer_100gb", tier: "100gb" },
    items: {
      data: [
        {
          quantity: 1,
          current_period_start: 100,
          current_period_end: 200,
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
    ...overrides,
  };
}

describe("portal sync for the storage plan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STRIPE_STORAGE_PRICE_ID_100GB = "price_100";
    process.env.STRIPE_STORAGE_PRICE_ID_200GB = "price_200";
    process.env.STRIPE_STORAGE_PRICE_ID_1TB = "price_1tb";
    process.env.STRIPE_STORAGE_HISTORICAL_OFFERS = "";
    mocks.reconcileSubscriptionObservation.mockResolvedValue({ applied: true });
    mocks.findBillingOfferByStripePriceId.mockResolvedValue({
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
    });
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
    mocks.getSubscription.mockResolvedValue(stored());
  });

  it("does nothing without a stored storage subscription", async () => {
    mocks.getSubscription.mockResolvedValue(null);
    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(false);
    expect(mocks.retrieveSubscription).not.toHaveBeenCalled();
  });

  it("records a portal cancellation reusing the stored event watermark", async () => {
    mocks.retrieveSubscription.mockResolvedValue(remote({ cancel_at: 200 }));

    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(true);

    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        stripeSubscriptionId: "sub_storage",
        tier: "100gb",
        cancelAtPeriodEnd: true,
        cancelAt: new Date(200_000),
        stripeEventId: "sync:sub_storage",
        stripeEventCreatedAt: new Date(80_000),
        replaceExistingSubscription: false,
      }),
    );
  });

  it("skips the write when nothing changed", async () => {
    mocks.retrieveSubscription.mockResolvedValue(remote());
    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(false);
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
  });

  it("cancels the row when Stripe no longer knows the subscription", async () => {
    mocks.retrieveSubscription.mockRejectedValue({ statusCode: 404, code: "resource_missing" });
    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(true);
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "canceled",
        tier: "100gb",
        stripeEventId: "sync:sub_storage:missing",
        replaceExistingSubscription: false,
      }),
    );
  });

  it("ignores a subscription that another user owns", async () => {
    mocks.retrieveSubscription.mockResolvedValue(
      remote({ metadata: { ...OWNER, beutlUserId: "user-2", planId: "storage" } }),
    );
    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(false);
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
  });

  it("marks an unrecognized Price invalid while keeping the stored tier", async () => {
    mocks.retrieveSubscription.mockResolvedValue(
      remote({
        items: {
          data: [
            {
              quantity: 1,
              current_period_start: 100,
              current_period_end: 200,
              price: {
                id: "price_unknown",
                product: "prod_x",
                unit_amount: 1,
                currency: "usd",
                recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
              },
            },
          ],
        },
      }),
    );
    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(true);
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({ status: "invalid_price", tier: "100gb", billingOfferId: null }),
    );
  });

  it("recognizes a portal cancellation reported only through cancel_at", async () => {
    // On current API versions the portal leaves cancel_at_period_end false and
    // records the scheduled end in cancel_at, so reading only the boolean would
    // report the plan as unchanged.
    mocks.retrieveSubscription.mockResolvedValue(
      remote({ cancel_at_period_end: false, cancel_at: 200, canceled_at: 900 }),
    );

    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(true);
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({ status: "active", cancelAtPeriodEnd: true }),
    );
  });

  it("orders a cancellation resumption after the preceding canonical read", async () => {
    mocks.getSubscription.mockResolvedValueOnce(stored()).mockResolvedValueOnce(
      stored({
        cancelAtPeriodEnd: true,
        stripeCanonicalObservedAt: new Date("2026-08-10T00:00:00.000Z"),
      }),
    );
    mocks.retrieveSubscription
      .mockResolvedValueOnce(remote({ cancel_at_period_end: true, canceled_at: 900 }))
      .mockResolvedValueOnce(remote({ canceled_at: null }));

    await syncStorageSubscriptionFromStripe("user-1");
    await syncStorageSubscriptionFromStripe("user-1");

    const [canceled, resumed] = mocks.reconcileSubscriptionObservation.mock.calls.map(
      ([observation]) => observation,
    );
    expect(resumed).toMatchObject({
      cancelAtPeriodEnd: false,
      stripeEventCreatedAt: new Date(80_000),
      replaceExistingSubscription: false,
    });
    expect(resumed.stripeCanonicalObservedAt.getTime()).toBeGreaterThanOrEqual(
      canceled.stripeCanonicalObservedAt.getTime(),
    );
  });

  it("records the terminal status once the cancellation takes effect", async () => {
    mocks.retrieveSubscription.mockResolvedValue(remote({ status: "canceled" }));

    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(true);
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({ status: "canceled" }),
    );
  });

  // The subscription as Stripe reports it on a Price that is no longer sold.
  const onHistoricalPrice = () =>
    remote({
      metadata: { ...OWNER, planId: "storage", tier: "100gb" },
      items: {
        data: [
          {
            quantity: 1,
            current_period_start: 100,
            current_period_end: 201,
            price: {
              id: "price_100_v0",
              active: false,
              type: "recurring",
              product: "prod_100gb",
              unit_amount: 400,
              currency: "usd",
              recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
            },
          },
        ],
      },
    });

  it("keeps a paid historical Price valid after checkout rotates", async () => {
    process.env.STRIPE_STORAGE_HISTORICAL_OFFERS = "price_100_v0:prod_100gb:100gb";
    mocks.findBillingOfferByStripePriceId.mockResolvedValue({
      id: "offer_100gb_v0",
      kind: "storage",
      stripePriceId: "price_100_v0",
      stripeProductId: "prod_100gb",
      unitAmount: 400,
      currency: "usd",
      recurringInterval: "month",
      recurringIntervalCount: 1,
      tier: "100gb",
      checkoutEnabled: false,
    });
    mocks.retrieveSubscription.mockResolvedValue(onHistoricalPrice());

    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(true);
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "active",
        tier: "100gb",
        billingOfferId: "offer_100gb_v0",
      }),
    );
  });

  it("imports an owned archived Price as a disabled historical offer", async () => {
    process.env.STRIPE_STORAGE_HISTORICAL_OFFERS = "price_100_v0:prod_100gb:100gb";
    mocks.findBillingOfferByStripePriceId.mockResolvedValue(null);
    mocks.registerHistoricalBillingOffer.mockImplementation(async ({ terms }) => ({
      id: "offer_imported_history",
      ...terms,
      checkoutEnabled: false,
    }));
    const subscription = onHistoricalPrice();
    mocks.retrievePrice.mockResolvedValue(subscription.items.data[0].price);
    mocks.retrieveSubscription.mockResolvedValue(subscription);

    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(true);
    expect(mocks.registerHistoricalBillingOffer).toHaveBeenCalledWith({
      ownershipVerified: true,
      terms: expect.objectContaining({
        stripePriceId: "price_100_v0",
        kind: "storage",
        tier: "100gb",
      }),
    });
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({ status: "active", billingOfferId: "offer_imported_history" }),
    );
  });

  it.each([
    ["belongs to another customer", { customer: "cus_other" }],
    ["carries no owner metadata", { metadata: {} }],
  ])("ignores a subscription that %s", async (_label, overrides) => {
    mocks.retrieveSubscription.mockResolvedValue(
      remote({ ...overrides, cancel_at_period_end: true }),
    );

    await expect(syncStorageSubscriptionFromStripe("user-1")).resolves.toBe(false);
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
  });
});
