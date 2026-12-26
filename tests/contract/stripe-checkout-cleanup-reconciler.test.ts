import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  listDue: vi.fn(),
  claim: vi.fn(),
  complete: vi.fn(),
  reschedule: vi.fn(),
  intervention: vi.fn(),
  retrieveSession: vi.fn(),
  expire: vi.fn(),
  paymentRetrieve: vi.fn(),
  scheduleRefund: vi.fn(),
  claimDetached: vi.fn(),
  claimDetachedSubscription: vi.fn(),
  completeDetachedSubscription: vi.fn(),
  bindDetachedAtomic: vi.fn(),
  terminalDetached: vi.fn(),
  rescheduleDetached: vi.fn(),
  interventionDetached: vi.fn(),
  deleteAttempt: vi.fn(),
  claimInterventions: vi.fn(),
  markIntervention: vi.fn(),
  resolveIntervention: vi.fn(),
  recordResolution: vi.fn(),
  scheduleResolutionRefunds: vi.fn(),
  resolutionRefundState: vi.fn(),
  resolutionRefundsSettled: vi.fn(),
  markResolutionResolved: vi.fn(),
  markResolutionIntervention: vi.fn(),
  findPackagePaymentReference: vi.fn(),
  rescheduleIntervention: vi.fn(),
  recordIntervention: vi.fn(),
  getResolution: vi.fn(),
  finalizeResolution: vi.fn(),
}));

vi.mock("@beutl/db", () => ({
  listDueStripeCheckoutCleanups: mocks.listDue,
  claimStripeCheckoutCleanup: mocks.claim,
  completeStripeCheckoutCleanup: mocks.complete,
  rescheduleStripeCheckoutCleanup: mocks.reschedule,
  markStripeCheckoutCleanupIntervention: mocks.intervention,
  schedulePackagePaymentRefundAttempt: mocks.scheduleRefund,
  scheduleBillingRefundAttempt: mocks.scheduleRefund,
  deleteSubscriptionCheckoutAttemptBySessionId: mocks.deleteAttempt,
  deletePackageCheckoutAttemptBySessionId: mocks.deleteAttempt,
  claimDetachedPackageCheckoutAttempt: mocks.claimDetached,
  claimDetachedSubscriptionCheckoutAttempts: mocks.claimDetachedSubscription,
  completeDetachedSubscriptionCheckoutRecovery: mocks.completeDetachedSubscription,
  markDetachedPackageCheckoutRecoveryTerminal: mocks.terminalDetached,
  bindDetachedPackageCheckoutRecoveryAndScheduleCleanup: mocks.bindDetachedAtomic,
  rescheduleDetachedPackageCheckoutRecovery: mocks.rescheduleDetached,
  markDetachedPackageCheckoutRecoveryIntervention: mocks.interventionDetached,
  claimPackageCheckoutInterventions: mocks.claimInterventions,
  markPackageCheckoutAttemptIntervention: mocks.markIntervention,
  resolvePackageCheckoutAttemptIntervention: mocks.resolveIntervention,
  recordPackageCheckoutResolution: mocks.recordResolution,
  schedulePackageCheckoutResolutionRefunds: mocks.scheduleResolutionRefunds,
  packageCheckoutResolutionRefundState: mocks.resolutionRefundState,
  packageCheckoutResolutionRefundsSettled: mocks.resolutionRefundsSettled,
  markPackageCheckoutResolutionResolved: mocks.markResolutionResolved,
  markPackageCheckoutResolutionIntervention: mocks.markResolutionIntervention,
  findPackagePaymentReference: mocks.findPackagePaymentReference,
  reschedulePackageCheckoutIntervention: mocks.rescheduleIntervention,
  recordPackageCheckoutIntervention: mocks.recordIntervention,
  getPackageCheckoutResolution: mocks.getResolution,
  finalizePackageCheckoutResolution: mocks.finalizeResolution,
}));
import { reconcileStripeCheckoutCleanups } from "../../packages/api/src/billing/stripe-checkout-cleanups";

describe("Stripe Checkout cleanup reconciler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.claimDetached.mockResolvedValue([]);
    mocks.claimInterventions.mockResolvedValue([]);
    mocks.claimDetachedSubscription.mockResolvedValue([]);
    mocks.listDue.mockResolvedValue([
      {
        id: "c1",
        sessionId: "cs_1",
        kind: "package",
        userId: "u1",
        packageId: "p1",
        customerId: "cus_1",
        attempts: 1,
      },
    ]);
    mocks.claim.mockResolvedValue({
      id: "c1",
      sessionId: "cs_1",
      kind: "package",
      userId: "u1",
      packageId: "p1",
      customerId: "cus_1",
      attempts: 2,
    });
    mocks.retrieveSession.mockResolvedValue({
      id: "cs_1",
      status: "open",
      customer: "cus_1",
      metadata: { beutlApplication: "beutl-web", beutlUserId: "u1" },
    });
    mocks.bindDetachedAtomic.mockResolvedValue(true);
    mocks.recordResolution.mockResolvedValue({});
    mocks.scheduleResolutionRefunds.mockResolvedValue({});
    mocks.resolutionRefundState.mockResolvedValue("settled");
    mocks.resolutionRefundsSettled.mockResolvedValue(true);
    mocks.markResolutionResolved.mockResolvedValue({ count: 1 });
    mocks.rescheduleIntervention.mockResolvedValue({ count: 1 });
    mocks.getResolution.mockResolvedValue({ revision: 1 });
    mocks.findPackagePaymentReference.mockResolvedValue({
      fulfillmentValidated: true,
      revokedAt: null,
    });
    mocks.claimDetached.mockResolvedValue([]);
  });

  it("expires open sessions and completes only after remote resolution", async () => {
    mocks.expire.mockResolvedValue({ id: "cs_1", status: "expired" });
    const result = await reconcileStripeCheckoutCleanups(
      new Date("2026-08-25T00:00:00Z"),
      "sk_test",
      {
        checkout: { sessions: { retrieve: mocks.retrieveSession, expire: mocks.expire } },
        paymentIntents: { retrieve: mocks.paymentRetrieve },
      } as never,
    );
    expect(mocks.listDue).toHaveBeenCalled();
    expect(mocks.claim).toHaveBeenCalled();
    expect(mocks.expire).toHaveBeenCalledWith("cs_1");
    expect(mocks.complete).toHaveBeenCalledWith({ id: "c1", leaseToken: expect.any(String) });
    expect(result.completed).toBe(1);
  });

  describe("a completed package purchase whose buyer or package is being deleted", () => {
    const reconcile = () =>
      reconcileStripeCheckoutCleanups(new Date("2026-08-25T00:00:00Z"), "sk_test", {
        checkout: { sessions: { retrieve: mocks.retrieveSession, expire: mocks.expire } },
        paymentIntents: { retrieve: mocks.paymentRetrieve },
      } as never);
    beforeEach(() => {
      mocks.retrieveSession.mockResolvedValue({
        id: "cs_1",
        status: "complete",
        customer: "cus_1",
        payment_intent: "pi_1",
        metadata: { beutlApplication: "beutl-web", beutlUserId: "u1" },
      });
      mocks.paymentRetrieve.mockResolvedValue({
        id: "pi_1",
        amount: 500,
        currency: "usd",
        customer: "cus_1",
        metadata: { beutlPurchaseKind: "package", beutlUserId: "u1", packageId: "p1" },
      });
    });

    it.each([
      ["still active", null],
      ["already refunded or disputed", new Date("2026-08-01T00:00:00Z")],
    ])("does not refund a delivered purchase that is %s", async (_, revokedAt) => {
      mocks.findPackagePaymentReference.mockResolvedValue({
        fulfillmentValidated: true,
        revokedAt,
      });
      expect((await reconcile()).completed).toBe(1);
      expect(mocks.findPackagePaymentReference).toHaveBeenCalledWith({ paymentId: "pi_1" });
      expect(mocks.scheduleRefund).not.toHaveBeenCalled();
      expect(mocks.deleteAttempt).toHaveBeenCalledWith({ stripeCheckoutSessionId: "cs_1" });
    });

    // Payment and deletion can race. The deletion then keeps the purchase from being delivered.
    it.each([
      ["was never recorded", null],
      ["was not delivered", { fulfillmentValidated: false, revokedAt: null }],
    ])("refunds a payment that %s", async (_, reference) => {
      mocks.findPackagePaymentReference.mockResolvedValue(reference);
      expect((await reconcile()).completed).toBe(1);
      expect(mocks.scheduleRefund).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ paymentIntentId: "pi_1", amount: 500, currency: "usd" }),
      );
    });
  });

  it("replays a response-lost detached create with its exact key and atomically records cleanup", async () => {
    mocks.listDue.mockResolvedValue([]);
    mocks.claimDetached.mockResolvedValue([
      {
        id: "a1",
        discoveryToken: "a1",
        createdAt: new Date("2026-08-25T00:00:00Z"),
        userId: "u1",
        packageId: "p1",
        customerId: "cus_1",
        paramsJson: JSON.stringify({
          mode: "payment",
          customer: "cus_1",
          metadata: {
            beutlApplication: "beutl-web",
            beutlUserId: "u1",
            beutlPurchaseKind: "package",
            packageId: "p1",
            packageCheckoutAttemptId: "a1",
          },
        }),
        checkoutKey: "key-1",
        recoveryAttempts: 1,
      },
    ]);
    mocks.retrieveSession.mockResolvedValue({
      id: "cs_recovered",
      status: "open",
      customer: "cus_1",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "u1",
        beutlPurchaseKind: "package",
        packageId: "p1",
      },
      amount_total: null,
      currency: null,
    });
    const client = {
      checkout: {
        sessions: {
          create: vi.fn().mockResolvedValue({
            id: "cs_recovered",
            status: "open",
            mode: "payment",
            customer: "cus_1",
            metadata: {
              beutlApplication: "beutl-web",
              beutlUserId: "u1",
              beutlPurchaseKind: "package",
              packageId: "p1",
              packageCheckoutAttemptId: "a1",
            },
            amount_total: null,
            currency: null,
          }),
          retrieve: mocks.retrieveSession,
          expire: mocks.expire,
          list: vi.fn().mockResolvedValue({ data: [], has_more: false }),
        },
      },
    };
    await reconcileStripeCheckoutCleanups(
      new Date("2026-08-25T00:00:00Z"),
      "sk_test",
      client as never,
    );
    expect(mocks.claimInterventions).toHaveBeenCalled();
    expect(client.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "payment" }),
      expect.objectContaining({
        idempotencyKey: "key-1",
        timeout: expect.any(Number),
        maxNetworkRetries: 2,
      }),
    );
    expect(mocks.rescheduleDetached).not.toHaveBeenCalled();
    expect(mocks.bindDetachedAtomic).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a1", stripeCheckoutSessionId: "cs_recovered" }),
    );
  });

  async function reconcileTwoCompletedSessions(accountDeletionAt: Date | null) {
    mocks.listDue.mockResolvedValue([]);
    mocks.claimInterventions.mockResolvedValue([
      {
        id: "intervention-1",
        discoveryToken: "token-1",
        createdAt: new Date("2026-08-25T00:00:00Z"),
        userId: "u1",
        packageId: "p1",
        customerId: "cus_1",
        accountDeletionAt,
        paramsJson: JSON.stringify({
          line_items: [{ price_data: { unit_amount: 500, currency: "usd" } }],
          metadata: { packageCheckoutAttemptId: "token-1" },
        }),
        expiresAt: new Date("2026-08-26T00:00:00Z"),
      },
    ]);
    const sessions = [
      {
        id: "cs_a",
        mode: "payment",
        status: "complete",
        customer: "cus_1",
        amount_total: 500,
        currency: "usd",
        payment_intent: "pi_a",
        metadata: {
          beutlApplication: "beutl-web",
          beutlUserId: "u1",
          beutlPurchaseKind: "package",
          packageId: "p1",
          packageCheckoutAttemptId: "token-1",
        },
      },
      {
        id: "cs_b",
        mode: "payment",
        status: "complete",
        customer: "cus_1",
        amount_total: 500,
        currency: "usd",
        payment_intent: "pi_b",
        metadata: {
          beutlApplication: "beutl-web",
          beutlUserId: "u1",
          beutlPurchaseKind: "package",
          packageId: "p1",
          packageCheckoutAttemptId: "token-1",
        },
      },
    ];
    const client = {
      checkout: {
        sessions: {
          list: vi.fn(async ({ status }: { status: string }) => ({
            data: status === "complete" ? sessions : [],
            has_more: false,
          })),
          retrieve: mocks.retrieveSession,
          expire: mocks.expire,
        },
      },
      paymentIntents: {
        retrieve: vi.fn(async (id: string) => ({
          id,
          status: "succeeded",
          amount: 500,
          amount_received: 500,
          currency: "usd",
          customer: "cus_1",
          created: id === "pi_a" ? 1 : 2,
          metadata: { beutlPurchaseKind: "package", beutlUserId: "u1", packageId: "p1" },
          latest_charge: { id: `ch_${id}`, created: id === "pi_a" ? 1 : 2 },
        })),
      },
      refunds: { list: vi.fn(async () => ({ data: [], has_more: false })) },
    };
    await reconcileStripeCheckoutCleanups(
      new Date("2026-08-25T00:00:00Z"),
      "sk_test",
      client as never,
    );
  }
  const refundsOf = (paymentIntentId: string) =>
    expect.objectContaining({ refunds: [expect.objectContaining({ paymentIntentId })] });

  it("hydrates multiple completed Sessions and schedules noncanonical refund through production reconciliation", async () => {
    await reconcileTwoCompletedSessions(null);
    expect(mocks.scheduleResolutionRefunds).toHaveBeenCalledExactlyOnceWith(refundsOf("pi_b"));
  });

  it.each([
    ["active", null],
    ["partly refunded", new Date("2026-08-20T00:00:00Z")],
  ])("keeps a delivered, %s payment when several are cleaned up", async (_, revokedAt) => {
    mocks.findPackagePaymentReference.mockImplementation(async ({ paymentId }) =>
      paymentId === "pi_b" ? { fulfillmentValidated: true, revokedAt } : null,
    );
    await reconcileTwoCompletedSessions(new Date("2026-08-25T00:00:00Z"));
    expect(mocks.scheduleResolutionRefunds).toHaveBeenCalledExactlyOnceWith(refundsOf("pi_a"));
  });
});
