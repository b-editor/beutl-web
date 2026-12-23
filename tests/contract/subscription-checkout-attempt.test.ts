import { describe, expect, it, vi } from "vite-plus/test";
import {
  bindSubscriptionCheckoutSession,
  deleteSubscriptionCheckoutAttempt,
  getOrCreateSubscriptionCheckoutAttempt,
} from "../../packages/db/src/subscription-checkout-attempt";

describe("subscription checkout attempts", () => {
  it("keeps an expired local lease when a Checkout Session is already bound", async () => {
    const now = new Date("2026-08-12T00:00:00.000Z");
    const existing = {
      userId: "user-1",
      checkoutKey: "attempt-old",
      billingOfferId: "offer-old",
      stripeCheckoutSessionId: "cs_still_open",
      expiresAt: new Date("2026-08-11T00:00:00.000Z"),
    };
    const transaction = {
      accountDeletionIntent: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      subscriptionCheckoutAttempt: {
        findUnique: vi.fn().mockResolvedValue(existing),
        upsert: vi.fn(),
      },
    };

    await expect(
      getOrCreateSubscriptionCheckoutAttempt({
        userId: "user-1",
        planId: "storage",
        billingOfferId: "offer-current",
        tier: "100gb",
        now,
        customerId: "cus_1",
        expiresAt: new Date("2026-08-13T00:00:00.000Z"),
        prisma: transaction as never,
      }),
    ).resolves.toBe(existing);

    expect(transaction.subscriptionCheckoutAttempt.upsert).not.toHaveBeenCalled();
  });

  it("restarts checkout after a settled deletion tombstone expires", async () => {
    const now = new Date("2026-08-12T00:00:00.000Z");
    const upsert = vi.fn().mockResolvedValue({ checkoutKey: "attempt-new" });
    const transaction = {
      accountDeletionIntent: { findFirst: vi.fn().mockResolvedValue(null) },
      subscriptionCheckoutAttempt: {
        findUnique: vi.fn().mockResolvedValue({
          userId: "user-1",
          checkoutKey: "attempt-old",
          billingOfferId: "offer-current",
          stripeCheckoutSessionId: null,
          expiresAt: new Date("2026-08-13T00:00:00.000Z"),
          accountDeletionAt: new Date("2026-08-10T00:00:00.000Z"),
          recoveryCompletedAt: new Date("2026-08-10T00:01:00.000Z"),
        }),
        upsert,
      },
    };

    await expect(
      getOrCreateSubscriptionCheckoutAttempt({
        userId: "user-1",
        planId: "storage",
        billingOfferId: "offer-current",
        tier: "100gb",
        now,
        customerId: "cus_1",
        expiresAt: new Date("2026-08-13T00:00:00.000Z"),
        prisma: transaction as never,
      }),
    ).resolves.toEqual({ checkoutKey: "attempt-new" });

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          accountDeletionAt: null,
          recoveryCompletedAt: null,
          recoveryAttempts: 0,
        }),
      }),
    );
  });

  it("keeps an unsettled deletion tombstone fenced after intent expiry", async () => {
    const upsert = vi.fn();
    const transaction = {
      accountDeletionIntent: { findFirst: vi.fn().mockResolvedValue(null) },
      subscriptionCheckoutAttempt: {
        findUnique: vi.fn().mockResolvedValue({
          userId: "user-1",
          checkoutKey: "attempt-old",
          billingOfferId: "offer-current",
          stripeCheckoutSessionId: null,
          expiresAt: new Date("2026-08-13T00:00:00.000Z"),
          accountDeletionAt: new Date("2026-08-10T00:00:00.000Z"),
          recoveryCompletedAt: null,
        }),
        upsert,
      },
    };

    await expect(
      getOrCreateSubscriptionCheckoutAttempt({
        userId: "user-1",
        planId: "storage",
        billingOfferId: "offer-current",
        tier: "100gb",
        now: new Date("2026-08-12T00:00:00.000Z"),
        customerId: "cus_1",
        expiresAt: new Date("2026-08-13T00:00:00.000Z"),
        prisma: transaction as never,
      }),
    ).rejects.toThrow("Account deletion is already authorized");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("deletes only the Checkout Session named by the cleanup caller", async () => {
    const transaction = {
      subscriptionCheckoutAttempt: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };

    await expect(
      deleteSubscriptionCheckoutAttempt({
        userId: "user-1",
        stripeCheckoutSessionId: "cs_old",
        prisma: transaction as never,
      }),
    ).resolves.toBe(true);

    expect(transaction.subscriptionCheckoutAttempt.deleteMany).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        stripeCheckoutSessionId: "cs_old",
      },
    });
  });

  it("preserves a post-cascade bound Session and writes cleanup outbox from stored customerId", async () => {
    const upsert = vi.fn().mockResolvedValue(undefined);
    const transaction = {
      subscriptionCheckoutAttempt: {
        findUnique: vi.fn().mockResolvedValue({
          userId: "user-1",
          checkoutKey: "key-1",
          billingOfferId: "offer-1",
          stripeCheckoutSessionId: null,
          customerId: "cus_1",
          accountDeletionAt: new Date(),
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      accountDeletionIntent: { findFirst: vi.fn().mockResolvedValue(null) },
      stripeCheckoutCleanup: {
        upsert,
        findUnique: vi.fn().mockResolvedValue(null),
        create: upsert,
        update: vi.fn(),
      },
    };
    await expect(
      bindSubscriptionCheckoutSession({
        userId: "user-1",
        planId: "storage",
        checkoutKey: "key-1",
        stripeCheckoutSessionId: "cs_late",
        expiresAt: new Date(),
        prisma: transaction as never,
      }),
    ).resolves.toBe("account-deletion-authorized");
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ sessionId: "cs_late", customerId: "cus_1" }),
      }),
    );
  });
});
