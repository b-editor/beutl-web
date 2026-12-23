import { beforeEach, describe, expect, it } from "vite-plus/test";
import { activateBillingOffer, setDbProvider, type BillingOfferTerms } from "@beutl/db";

// Storage sells one offer per tier, so the "one enabled offer per kind" rule
// becomes "one per (kind, tier)".
describe("storage billing offers", () => {
  const offers = new Map<string, any>();
  let nextId = 1;

  beforeEach(() => {
    offers.clear();
    nextId = 1;
    const billingOffer = {
      findUnique: async ({ where }: any) => {
        if (where.stripePriceId) {
          return (
            [...offers.values()].find((offer) => offer.stripePriceId === where.stripePriceId) ??
            null
          );
        }
        return offers.get(where.id) ?? null;
      },
      findMany: async ({ where }: any) =>
        [...offers.values()].filter(
          (offer) =>
            offer.kind === where.kind && (where.tier === undefined || offer.tier === where.tier),
        ),
      upsert: async ({ where, create, update }: any) => {
        const existing = [...offers.values()].find(
          (offer) => offer.stripePriceId === where.stripePriceId,
        );
        if (existing) {
          const offer = { ...existing, ...update };
          offers.set(offer.id, offer);
          return { ...offer };
        }
        const offer = { id: `offer-${nextId++}`, tier: null, ...create };
        offers.set(offer.id, offer);
        return { ...offer };
      },
      update: async ({ where, data }: any) => {
        const offer = { ...offers.get(where.id), ...data };
        offers.set(where.id, offer);
        return { ...offer };
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const [id, offer] of offers) {
          if (
            offer.kind === where.kind &&
            offer.checkoutEnabled === where.checkoutEnabled &&
            id !== where.id.not &&
            (where.tier === undefined || offer.tier === where.tier)
          ) {
            offers.set(id, { ...offer, ...data });
            count++;
          }
        }
        return { count };
      },
    };
    const prisma = {
      billingOffer,
      $transaction: async (callback: (tx: unknown) => Promise<unknown>) => await callback(prisma),
    };
    setDbProvider(async () => prisma as never);
  });

  const storageTerms = (
    stripePriceId: string,
    tier: BillingOfferTerms["tier"],
    overrides: Partial<BillingOfferTerms> = {},
  ): BillingOfferTerms => ({
    kind: "storage",
    stripePriceId,
    stripeProductId: `prod_${tier}`,
    unitAmount: 500,
    currency: "usd",
    recurringInterval: "month",
    recurringIntervalCount: 1,
    tier,
    ...overrides,
  });

  // The Price each tier is sold at right now.
  const onSale = () =>
    Object.fromEntries(
      [...offers.values()]
        .filter((offer) => offer.checkoutEnabled)
        .map((offer) => [offer.tier, offer.stripePriceId]),
    );

  it("keeps one enabled offer per tier", async () => {
    await activateBillingOffer({ terms: storageTerms("price_100_v1", "100gb") });
    await activateBillingOffer({ terms: storageTerms("price_200_v1", "200gb") });
    expect(onSale()).toEqual({ "100gb": "price_100_v1", "200gb": "price_200_v1" });

    await activateBillingOffer({
      terms: storageTerms("price_100_v2", "100gb", { unitAmount: 600 }),
    });
    expect(onSale()).toEqual({ "100gb": "price_100_v2", "200gb": "price_200_v1" });
    expect(offers.size).toBe(3);
  });

  it("rejects malformed storage terms", async () => {
    await expect(activateBillingOffer({ terms: storageTerms("p1", null) })).rejects.toThrow(
      /known tier/,
    );
    await expect(
      activateBillingOffer({ terms: storageTerms("p2", "100gb", { unitAmount: 0 }) }),
    ).rejects.toThrow();
    await expect(
      activateBillingOffer({ terms: storageTerms("p3", "100gb", { recurringInterval: "year" }) }),
    ).rejects.toThrow();
    await expect(
      activateBillingOffer({
        terms: { ...storageTerms("p4", "100gb"), kind: "pro" } as unknown as BillingOfferTerms,
      }),
    ).rejects.toThrow(/Unknown billing offer kind/);
  });

  it("refuses a storage price re-recorded under another tier", async () => {
    await activateBillingOffer({ terms: storageTerms("price_shared", "100gb") });
    await expect(
      activateBillingOffer({
        terms: storageTerms("price_shared", "200gb", { stripeProductId: "prod_100gb" }),
      }),
    ).rejects.toThrow(/conflicts/);
  });
});
