import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  pricesRetrieve: vi.fn(),
  findCustomerByUserId: vi.fn(),
  findPackagesForBillingHistory: vi.fn(),
  getUserPaymentHistory: vi.fn(),
  resolveStorageQuota: vi.fn(),
  findBillingOfferByStripePriceId: vi.fn(),
  getSubscription: vi.fn(),
}));

vi.mock("@beutl/db", () => ({
  getDb: mocks.getDb,
  findCustomerByUserId: mocks.findCustomerByUserId,
  findPackagesForBillingHistory: mocks.findPackagesForBillingHistory,
  getUserPaymentHistory: mocks.getUserPaymentHistory,
  resolveStorageQuota: mocks.resolveStorageQuota,
  findBillingOfferByStripePriceId: mocks.findBillingOfferByStripePriceId,
  getSubscription: mocks.getSubscription,
}));
vi.mock("@/lib/stripe/config", () => ({
  createStripe: () => ({ prices: { retrieve: mocks.pricesRetrieve } }),
}));
vi.mock("@/lib/stripe/billing-documents", () => ({
  retrieveBillingDocuments: vi.fn().mockResolvedValue({
    subscriptionPayments: [],
    documentByPaymentIntentId: new Map(),
  }),
}));

import { retrieveBillingPage } from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/billing/queries";

const GIB = 1024 * 1024 * 1024;
const FUTURE = new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000);

// A stored storage subscription, as getEntitlementSubscription returns it when
// no grant takes its place.
function stripeSubscription(overrides: Record<string, unknown> = {}) {
  return {
    source: "stripe",
    grant: null,
    status: "active",
    planId: "storage",
    tier: "200gb",
    billingOfferId: "offer_storage",
    currentPeriodEnd: FUTURE,
    cancelAt: null,
    cancelAtPeriodEnd: false,
    entitlementHeld: false,
    ...overrides,
  };
}

describe("billing page storage plan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDb.mockResolvedValue({});
    mocks.findCustomerByUserId.mockResolvedValue(null);
    mocks.findPackagesForBillingHistory.mockResolvedValue(new Map());
    mocks.getUserPaymentHistory.mockResolvedValue([]);
    process.env.STRIPE_STORAGE_PRICE_ID_100GB = "price_100";
    process.env.STRIPE_STORAGE_PRICE_ID_200GB = "price_200";
    process.env.STRIPE_STORAGE_PRICE_ID_1TB = "price_1tb";
    mocks.findBillingOfferByStripePriceId.mockResolvedValue(null);
    mocks.pricesRetrieve.mockRejectedValue(new Error("Stripe unreachable"));
  });

  it("shows no subscription to an account without one", async () => {
    mocks.resolveStorageQuota.mockResolvedValue({
      tier: null,
      quotaBytes: GIB,
      fileCountLimit: 10_000,
      subscription: null,
    });

    const page = await retrieveBillingPage("user-1");

    expect(page.subscription).toBeNull();
    expect(page.storageQuota).toEqual({ tier: null, quotaBytes: GIB });
  });

  it("lists an active storage subscription with its tier and next billing date", async () => {
    mocks.resolveStorageQuota.mockResolvedValue({
      tier: "200gb",
      quotaBytes: 200 * GIB,
      fileCountLimit: 100_000,
      subscription: stripeSubscription(),
    });

    const page = await retrieveBillingPage("user-1");

    expect(page.subscription).toEqual({
      tier: "200gb",
      status: "active",
      currentPeriodEnd: FUTURE.toISOString(),
      showCancellationNotice: false,
    });
  });

  it("shows a scheduled cancellation with the cancel date as the end", async () => {
    const cancelAt = new Date(FUTURE.getTime() - 60_000);
    mocks.resolveStorageQuota.mockResolvedValue({
      tier: "100gb",
      quotaBytes: 100 * GIB,
      fileCountLimit: 100_000,
      subscription: stripeSubscription({ tier: "100gb", cancelAtPeriodEnd: true, cancelAt }),
    });

    const page = await retrieveBillingPage("user-1");

    expect(page.subscription).toMatchObject({
      status: "cancelScheduled",
      currentPeriodEnd: cancelAt.toISOString(),
      showCancellationNotice: true,
    });
  });

  it("keeps the subscribed tier on a subscription that grants nothing right now", async () => {
    // past_due: the row still names its tier, the quota has fallen back to
    // free, and the customer is asked to sort the payment out.
    mocks.resolveStorageQuota.mockResolvedValue({
      tier: null,
      quotaBytes: GIB,
      fileCountLimit: 10_000,
      subscription: stripeSubscription({ status: "past_due" }),
    });

    const page = await retrieveBillingPage("user-1");

    expect(page.subscription).toMatchObject({ tier: "200gb", status: "needsAttention" });
    expect(page.storageQuota).toEqual({ tier: null, quotaBytes: GIB });
  });

  it("offers the plan again once a subscription has lapsed", async () => {
    mocks.resolveStorageQuota.mockResolvedValue({
      tier: null,
      quotaBytes: GIB,
      fileCountLimit: 10_000,
      subscription: stripeSubscription({ status: "canceled", currentPeriodEnd: new Date(0) }),
    });

    const page = await retrieveBillingPage("user-1");

    expect(page.subscription).toBeNull();
  });

  it("describes only the tiers whose Price could be sold right now", async () => {
    mocks.resolveStorageQuota.mockResolvedValue({
      tier: null,
      quotaBytes: GIB,
      fileCountLimit: 10_000,
      subscription: null,
    });
    const price = (id: string, unitAmount: number, active: boolean) => ({
      id,
      active,
      type: "recurring",
      unit_amount: unitAmount,
      currency: "usd",
      product: `prod_${id}`,
      recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
    });
    mocks.pricesRetrieve.mockImplementation(async (priceId: string) => {
      if (priceId === "price_100") return price(priceId, 500, true);
      // Archived in the Stripe Dashboard: activation would refuse it, so the
      // dialog must not offer it either.
      if (priceId === "price_200") return price(priceId, 900, false);
      throw new Error("unknown price");
    });

    const page = await retrieveBillingPage("user-1");

    expect(page.storageTierPrices).toEqual({
      "100gb": { unitAmount: 500, currency: "usd" },
      "200gb": null,
      "1tb": null,
    });
  });
});

describe("billing page granted plans", () => {
  const grantEndsAt = new Date(Date.now() + 60 * 24 * 60 * 60 * 1_000);

  // A grant in effect, as getEntitlementSubscription shapes it.
  const storageGrant = {
    source: "grant",
    status: "active",
    planId: "storage",
    tier: "1tb",
    billingOfferId: null,
    currentPeriodStart: new Date(),
    currentPeriodEnd: FUTURE,
    cancelAt: grantEndsAt,
    cancelAtPeriodEnd: false,
    entitlementHeld: false,
    grant: { id: "grant-1", endsAt: grantEndsAt },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDb.mockResolvedValue({});
    mocks.findCustomerByUserId.mockResolvedValue(null);
    mocks.findPackagesForBillingHistory.mockResolvedValue(new Map());
    mocks.getUserPaymentHistory.mockResolvedValue([]);
    mocks.findBillingOfferByStripePriceId.mockResolvedValue(null);
    mocks.pricesRetrieve.mockRejectedValue(new Error("Stripe unreachable"));
    mocks.getSubscription.mockResolvedValue(null);
    mocks.resolveStorageQuota.mockResolvedValue({
      tier: null,
      quotaBytes: GIB,
      fileCountLimit: 10_000,
      subscription: null,
    });
  });

  it("shows a granted storage tier with the end of the grant", async () => {
    mocks.resolveStorageQuota.mockResolvedValue({
      tier: "1tb",
      quotaBytes: 1024 * GIB,
      fileCountLimit: 100_000,
      subscription: storageGrant,
    });

    const page = await retrieveBillingPage("user-1");

    expect(page.subscription).toEqual({
      tier: "1tb",
      status: "granted",
      currentPeriodEnd: grantEndsAt.toISOString(),
      showCancellationNotice: false,
    });
  });

  it("keeps a failed Stripe payment manageable behind a storage grant", async () => {
    mocks.resolveStorageQuota.mockResolvedValue({
      tier: "1tb",
      quotaBytes: 1024 * GIB,
      fileCountLimit: 100_000,
      subscription: storageGrant,
    });
    mocks.getSubscription.mockResolvedValue(
      stripeSubscription({ status: "past_due", tier: "100gb" }),
    );

    const page = await retrieveBillingPage("user-1");

    expect(mocks.getSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ planId: "storage" }),
    );
    expect(page.subscription).toMatchObject({ tier: "100gb", status: "needsAttention" });
    // The quota still comes from the grant.
    expect(page.storageQuota).toEqual({ tier: "1tb", quotaBytes: 1024 * GIB });
  });

  it("shows the grant once the Stripe subscription behind it has ended", async () => {
    mocks.resolveStorageQuota.mockResolvedValue({
      tier: "1tb",
      quotaBytes: 1024 * GIB,
      fileCountLimit: 100_000,
      subscription: { ...storageGrant, cancelAt: null, grant: { id: "grant-1", endsAt: null } },
    });
    mocks.getSubscription.mockResolvedValue(stripeSubscription({ status: "canceled" }));

    const page = await retrieveBillingPage("user-1");

    expect(page.subscription).toEqual({
      tier: "1tb",
      status: "granted",
      currentPeriodEnd: null,
      showCancellationNotice: false,
    });
  });

  it("does not read the Stripe row again without a grant", async () => {
    await retrieveBillingPage("user-1");
    expect(mocks.getSubscription).not.toHaveBeenCalled();
  });
});
