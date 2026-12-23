import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  addAuditLog: vi.fn(),
  constructEvent: vi.fn(),
  createUserPackage: vi.fn(),
  deleteSubscriptionCheckoutAttempt: vi.fn(),
  findBillingOfferByStripePriceId: vi.fn(),
  findCustomerByStripeId: vi.fn(),
  findPackagePaymentReference: vi.fn(),
  findStripeCustomerOwnershipByStripeId: vi.fn(),
  getSubscription: vi.fn(),
  reconcileSubscriptionObservation: vi.fn(),
  reconcileSubscriptionEntitlementHold: vi.fn(),
  registerHistoricalBillingOffer: vi.fn(),
  recordPackagePaymentSucceeded: vi.fn(),
  refundPackagePayment: vi.fn(),
  resolvePackagePayment: vi.fn(),
  resolvePackagePaymentOwner: vi.fn(),
  restorePackagePayment: vi.fn(),
  revokePackagePayment: vi.fn(),
  retrieveDispute: vi.fn(),
  retrievePaymentIntent: vi.fn(),
  retrieveSubscription: vi.fn(),
  retrieveRefund: vi.fn(),
  retrievePrice: vi.fn(),
  retrieveCharge: vi.fn(),
  listCharges: vi.fn(),
  listCheckoutSessions: vi.fn(),
  listDisputes: vi.fn(),
  listRefunds: vi.fn(),
  listInvoicePayments: vi.fn(),
  observeBillingRefundForPaymentIntent: vi.fn(),
  retrieveInvoice: vi.fn(),
  createRefund: vi.fn(),
}));

vi.mock("@beutl/api/billing/billing-refunds", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@beutl/api/billing/billing-refunds")>()),
  observeBillingRefundForPaymentIntent: mocks.observeBillingRefundForPaymentIntent,
}));

vi.mock("@beutl/next/audit-log", () => ({
  addAuditLog: mocks.addAuditLog,
  auditLogActions: {
    store: {
      paymentSucceeded: "store.paymentSucceeded",
    },
  },
}));
vi.mock("@/lib/stripe/config", () => ({
  createStripe: () => ({
    checkout: { sessions: { list: mocks.listCheckoutSessions } },
    subscriptions: {
      retrieve: mocks.retrieveSubscription,
    },
    paymentIntents: {
      retrieve: mocks.retrievePaymentIntent,
    },
    refunds: {
      create: mocks.createRefund,
      retrieve: mocks.retrieveRefund,
      list: mocks.listRefunds,
    },
    disputes: {
      list: mocks.listDisputes,
      retrieve: mocks.retrieveDispute,
    },
    prices: {
      retrieve: mocks.retrievePrice,
    },
    charges: {
      list: mocks.listCharges,
      retrieve: mocks.retrieveCharge,
    },
    invoicePayments: { list: mocks.listInvoicePayments },
    invoices: { retrieve: mocks.retrieveInvoice },
    webhooks: {
      constructEvent: mocks.constructEvent,
    },
  }),
}));
vi.mock("@/lib/stripe/package-payment", () => ({
  refundPackagePayment: mocks.refundPackagePayment,
  resolvePackagePayment: mocks.resolvePackagePayment,
  resolvePackagePaymentOwner: mocks.resolvePackagePaymentOwner,
}));
vi.mock("@beutl/db", () => ({
  createUserPackage: mocks.createUserPackage,
  deleteSubscriptionCheckoutAttempt: mocks.deleteSubscriptionCheckoutAttempt,
  findBillingOfferByStripePriceId: mocks.findBillingOfferByStripePriceId,
  findCustomerByStripeId: mocks.findCustomerByStripeId,
  findPackagePaymentReference: mocks.findPackagePaymentReference,
  findStripeCustomerOwnershipByStripeId: mocks.findStripeCustomerOwnershipByStripeId,
  getSubscription: mocks.getSubscription,
  listSubscriptionsByUserId: async ({ userId }: { userId: string }) => {
    const stored = await mocks.getSubscription({ userId, planId: "storage" });
    return stored ? [stored] : [];
  },
  PACKAGE_PAYMENT_EVENT_RANK: {
    paymentSucceeded: 10,
    refundSucceeded: 20,
    disputeRevoked: 30,
    disputeRestored: 40,
  },
  reconcileSubscriptionObservation: mocks.reconcileSubscriptionObservation,
  reconcileSubscriptionEntitlementHold: mocks.reconcileSubscriptionEntitlementHold,
  registerHistoricalBillingOffer: mocks.registerHistoricalBillingOffer,
  recordPackagePaymentSucceeded: mocks.recordPackagePaymentSucceeded,
  restorePackagePayment: mocks.restorePackagePayment,
  revokePackagePayment: mocks.revokePackagePayment,
}));

import { POST } from "../../apps/web/src/app/api/stripe/webhook/route";

function webhookRequest(): Request {
  return new Request("https://beutl.example/api/stripe/webhook", {
    method: "POST",
    headers: {
      "stripe-signature": "test-signature",
    },
    body: "{}",
  });
}

function stripeEvent(type: string, object: Record<string, unknown>, created = 1_786_060_900) {
  return {
    id: `evt_${type.replaceAll(".", "_")}`,
    created,
    type,
    data: { object },
  };
}

function mockInvoicePaymentContext() {
  const invoicePayment = {
    id: "inpay_storage_1",
    invoice: "in_storage_1",
    amount_paid: 2_000,
    currency: "usd",
    status: "paid",
    payment: {
      type: "payment_intent",
      payment_intent: "pi_storage_invoice",
    },
  };
  mocks.retrievePaymentIntent.mockResolvedValue({
    id: "pi_storage_invoice",
    customer: "cus_1",
    amount_received: 2_000,
    currency: "usd",
    metadata: {},
  });
  mocks.listInvoicePayments.mockResolvedValue({
    data: [invoicePayment],
    has_more: false,
  });
  mocks.retrieveInvoice.mockResolvedValue({
    id: "in_storage_1",
    amount_paid: 2_000,
    currency: "usd",
    customer: "cus_1",
    status: "paid",
    parent: {
      subscription_details: { subscription: "sub_storage_1" },
    },
    period_start: 1_786_060_800,
    period_end: 1_788_739_200,
  });
  mocks.getSubscription.mockResolvedValue({
    userId: "user-1",
    stripeSubscriptionId: "sub_storage_1",
    billingOfferId: "offer_100gb",
  });
  mocks.retrieveSubscription.mockResolvedValue({
    id: "sub_storage_1",
    created: 1_786_060_700,
    customer: "cus_1",
    status: "active",
    metadata: {
      beutlApplication: "beutl-web",
      beutlUserId: "user-1",
      planId: "storage",
      billingOfferId: "offer_100gb",
    },
    items: {
      data: [
        {
          quantity: 1,
          price: {
            id: "price_100",
            product: "prod_100gb",
            unit_amount: 2_000,
            currency: "usd",
            recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
          },
          current_period_start: 1_786_060_800,
          current_period_end: 1_788_739_200,
        },
      ],
    },
  });
}

function mockMultiPaymentInvoice() {
  mockInvoicePaymentContext();
  const invoicePayments = [
    {
      id: "inpay_storage_1",
      invoice: "in_storage_1",
      amount_paid: 1_000,
      currency: "usd",
      status: "paid",
      payment: { type: "payment_intent", payment_intent: "pi_storage_1" },
    },
    {
      id: "inpay_storage_2",
      invoice: "in_storage_1",
      amount_paid: 1_000,
      currency: "usd",
      status: "paid",
      payment: { type: "payment_intent", payment_intent: "pi_storage_2" },
    },
  ];
  const paymentIntents = new Map([
    [
      "pi_storage_1",
      {
        id: "pi_storage_1",
        customer: "cus_1",
        amount_received: 1_000,
        currency: "usd",
        metadata: {},
      },
    ],
    [
      "pi_storage_2",
      {
        id: "pi_storage_2",
        customer: "cus_1",
        amount_received: 1_000,
        currency: "usd",
        metadata: {},
      },
    ],
  ]);
  const refundsByPaymentIntent = new Map<string, Array<Record<string, unknown>>>([
    ["pi_storage_1", []],
    ["pi_storage_2", []],
  ]);
  mocks.listInvoicePayments.mockImplementation(async (params: any) => {
    const paymentIntentId = params.payment?.payment_intent;
    if (paymentIntentId) {
      return {
        data: invoicePayments.filter(
          (payment) => payment.payment.payment_intent === paymentIntentId,
        ),
        has_more: false,
      };
    }
    if (params.invoice === "in_storage_1") {
      if (!params.starting_after) {
        return { data: [invoicePayments[0]], has_more: true };
      }
      if (params.starting_after === invoicePayments[0].id) {
        return { data: [invoicePayments[1]], has_more: false };
      }
    }
    throw new Error("Unexpected InvoicePayment list request");
  });
  mocks.retrievePaymentIntent.mockImplementation(async (id: string) => {
    const paymentIntent = paymentIntents.get(id);
    if (!paymentIntent) throw new Error(`Unexpected PaymentIntent ${id}`);
    return paymentIntent;
  });
  mocks.listRefunds.mockImplementation(async ({ payment_intent }: { payment_intent: string }) => ({
    data: refundsByPaymentIntent.get(payment_intent) ?? [],
    has_more: false,
  }));
  mocks.retrieveRefund.mockImplementation(async (id: string) => {
    const refund = [...refundsByPaymentIntent.values()]
      .flat()
      .find((candidate) => candidate.id === id);
    if (!refund) throw new Error(`Unexpected Refund ${id}`);
    return refund;
  });
  return { paymentIntents, refundsByPaymentIntent };
}

describe("Stripe subscription billing webhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STRIPE_ENDPOINT_SECRET = "whsec_test";
    process.env.STRIPE_STORAGE_PRICE_ID_100GB = "price_100";
    process.env.STRIPE_STORAGE_HISTORICAL_OFFERS = "";
    mocks.findCustomerByStripeId.mockResolvedValue({
      userId: "user-1",
      stripeId: "cus_1",
      ownership: {
        stripeId: "cus_1",
        userId: "user-1",
        migrationCohort: null,
        verifiedAt: new Date("2026-08-09T00:00:00.000Z"),
      },
    });
    mocks.findBillingOfferByStripePriceId.mockImplementation(
      async ({ stripePriceId }: { stripePriceId: string }) =>
        stripePriceId === "price_100"
          ? {
              id: "offer_100gb",
              kind: "storage",
              stripePriceId: "price_100",
              stripeProductId: "prod_100gb",
              unitAmount: 2_000,
              currency: "usd",
              recurringInterval: "month",
              recurringIntervalCount: 1,
              tier: "100gb",
              checkoutEnabled: true,
            }
          : null,
    );
    mocks.registerHistoricalBillingOffer.mockImplementation(
      async ({ terms }: { terms: Record<string, unknown> }) => ({
        id: "offer_historical",
        ...terms,
        checkoutEnabled: false,
      }),
    );
    mocks.createRefund.mockResolvedValue({
      id: "re_automatic",
      status: "succeeded",
    });
    mocks.listCharges.mockResolvedValue({ data: [], has_more: false });
    mocks.listCheckoutSessions.mockResolvedValue({
      data: [],
      has_more: false,
    });
    mocks.listDisputes.mockResolvedValue({ data: [], has_more: false });
    mocks.listInvoicePayments.mockResolvedValue({
      data: [],
      has_more: false,
    });
    mocks.listRefunds.mockResolvedValue({ data: [], has_more: false });
    mocks.observeBillingRefundForPaymentIntent.mockResolvedValue(false);
    mocks.findStripeCustomerOwnershipByStripeId.mockResolvedValue({
      stripeId: "cus_1",
      userId: "user-1",
      migrationCohort: null,
      verifiedAt: new Date("2026-08-09T00:00:00.000Z"),
      createdAt: new Date("2026-08-09T00:00:00.000Z"),
    });
    mocks.resolvePackagePayment.mockResolvedValue({
      status: "unrecognized",
    });
    mocks.resolvePackagePaymentOwner.mockResolvedValue({
      status: "unrecognized",
    });
    mocks.findPackagePaymentReference.mockResolvedValue(null);
    mocks.revokePackagePayment.mockResolvedValue(null);
    mocks.restorePackagePayment.mockResolvedValue(null);
    mocks.getSubscription.mockResolvedValue(null);
    mocks.retrievePaymentIntent.mockResolvedValue({
      id: "pi_1",
      customer: "cus_1",
      amount: 1000,
      amount_received: 1000,
      currency: "usd",
      status: "succeeded",
      metadata: {},
    });
  });

  it("advances the paid billing period", async () => {
    mocks.constructEvent.mockReturnValue(
      stripeEvent("invoice.paid", {
        id: "in_1",
        customer: "cus_1",
        parent: {
          subscription_details: {
            subscription: "sub_1",
          },
        },
      }),
    );
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_1",
      created: 1_786_060_700,
      customer: "cus_1",
      status: "active",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
      },
      items: {
        data: [
          {
            quantity: 1,
            price: {
              id: "price_100",
              product: "prod_100gb",
              unit_amount: 2_000,
              currency: "usd",
              recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
            },
            current_period_start: 1_786_060_800,
            current_period_end: 1_788_739_200,
          },
        ],
      },
    });

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith({
      userId: "user-1",
      stripeSubscriptionId: "sub_1",
      status: "active",
      planId: "storage",
      tier: "100gb",
      billingOfferId: "offer_100gb",
      currentPeriodStart: new Date(1_786_060_800_000),
      currentPeriodEnd: new Date(1_788_739_200_000),
      cancelAtPeriodEnd: false,
      cancelAt: null,
      stripeSubscriptionCreatedAt: new Date(1_786_060_700_000),
      stripeEventId: "evt_invoice_paid",
      stripeEventCreatedAt: new Date(1_786_060_900_000),
      stripeCanonicalObservedAt: expect.any(Date),
      replaceExistingSubscription: true,
    });
  });

  it("acknowledges a delayed paid invoice after local account removal", async () => {
    mocks.constructEvent.mockReturnValue(
      stripeEvent("invoice.paid", {
        id: "in_deleted_customer",
        customer: "cus_deleted",
        parent: {
          subscription_details: {
            subscription: "sub_deleted",
          },
        },
      }),
    );
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_deleted",
      customer: "cus_deleted",
      status: "active",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "deleted-user",
        planId: "storage",
      },
      items: { data: [] },
    });
    mocks.findCustomerByStripeId.mockResolvedValue(null);

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
  });

  it("holds nothing for a refund of a payment that is no subscription invoice", async () => {
    mocks.constructEvent.mockReturnValue(stripeEvent("refund.created", { id: "re_package" }));
    const canonicalRefund = {
      id: "re_package",
      payment_intent: "pi_package",
      amount: 1000,
      currency: "usd",
      status: "succeeded",
    };
    mocks.retrieveRefund.mockResolvedValue(canonicalRefund);
    mocks.listRefunds.mockResolvedValue({ data: [canonicalRefund], has_more: false });
    mocks.retrievePaymentIntent.mockResolvedValue({
      id: "pi_package",
      amount_received: 1000,
      currency: "usd",
      metadata: { packageId: "package-1" },
    });

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.reconcileSubscriptionEntitlementHold).not.toHaveBeenCalled();
  });

  it.each(["refund.created", "charge.dispute.created"])(
    "changes nothing on %s for an invoice of a plan that is no longer sold",
    async (type) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      mockInvoicePaymentContext();
      mocks.getSubscription.mockResolvedValue(null);
      mocks.retrieveSubscription.mockResolvedValue({
        id: "sub_pro_1",
        created: 1_786_060_700,
        customer: "cus_1",
        status: "canceled",
        metadata: { beutlApplication: "beutl-web", beutlUserId: "user-1", planId: "pro" },
        items: { data: [] },
      });
      const reversal = {
        id: "reversal_pro",
        payment_intent: "pi_storage_invoice",
        amount: 2_000,
        currency: "usd",
        status: type === "refund.created" ? "succeeded" : "needs_response",
      };
      mocks.retrieveRefund.mockResolvedValue(reversal);
      mocks.listRefunds.mockResolvedValue({ data: [reversal], has_more: false });
      mocks.retrieveDispute.mockResolvedValue(reversal);
      mocks.constructEvent.mockReturnValue(stripeEvent(type, { id: reversal.id }));

      expect((await POST(webhookRequest() as never)).status).toBe(200);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("no known plan"),
        expect.objectContaining({ stripeSubscriptionId: "sub_pro_1", planId: "pro" }),
      );
      expect(mocks.reconcileSubscriptionEntitlementHold).not.toHaveBeenCalled();
      expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
      // It is no package payment either: the call names none, which revokes nothing.
      expect(mocks.revokePackagePayment.mock.calls.map(([call]) => call.reference)).toEqual([
        undefined,
      ]);
      expect(mocks.createRefund).not.toHaveBeenCalled();
      warn.mockRestore();
    },
  );

  it("marks the stored subscription canceled when a refund follows a Stripe cancellation", async () => {
    mocks.constructEvent.mockReturnValue(stripeEvent("refund.created", { id: "re_sub" }));
    const canonicalRefund = {
      id: "re_sub",
      payment_intent: "pi_sub",
      amount: 1000,
      currency: "usd",
      status: "succeeded",
    };
    mocks.retrieveRefund.mockResolvedValue(canonicalRefund);
    mocks.listRefunds.mockResolvedValue({ data: [canonicalRefund], has_more: false });
    mocks.retrievePaymentIntent.mockResolvedValue({
      id: "pi_sub",
      customer: "cus_1",
      amount_received: 1000,
      currency: "usd",
      metadata: {},
    });
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_refunded",
      status: "active",
      planId: "storage",
      currentPeriodStart: new Date(Date.now() - 86_400_000),
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    });
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_refunded",
      customer: "cus_1",
      status: "canceled",
      created: 1_700_000_000,
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
      },
      items: { data: [] },
    });
    mocks.listCheckoutSessions.mockResolvedValue({
      data: [
        {
          id: "cs_refunded",
          status: "complete",
          subscription: "sub_refunded",
        },
      ],
      has_more: false,
    });

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        stripeSubscriptionId: "sub_refunded",
        status: "canceled",
        replaceExistingSubscription: false,
      }),
    );
    expect(mocks.deleteSubscriptionCheckoutAttempt).toHaveBeenCalledWith({
      userId: "user-1",
      stripeCheckoutSessionId: "cs_refunded",
    });
  });

  it("keeps a still-active subscription untouched when an unrelated refund arrives", async () => {
    mocks.constructEvent.mockReturnValue(stripeEvent("refund.created", { id: "re_other" }));
    const canonicalRefund = {
      id: "re_other",
      payment_intent: "pi_other",
      amount: 1000,
      currency: "usd",
      status: "succeeded",
    };
    mocks.retrieveRefund.mockResolvedValue(canonicalRefund);
    mocks.listRefunds.mockResolvedValue({ data: [canonicalRefund], has_more: false });
    mocks.retrievePaymentIntent.mockResolvedValue({
      id: "pi_other",
      customer: "cus_1",
      amount_received: 1000,
      currency: "usd",
      metadata: {},
    });
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_active",
      status: "active",
      planId: "storage",
      currentPeriodStart: new Date(Date.now() - 86_400_000),
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    });
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_active",
      customer: "cus_1",
      status: "active",
      created: 1_700_000_000,
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
      },
      items: { data: [] },
    });

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
    expect(mocks.registerHistoricalBillingOffer).not.toHaveBeenCalled();
  });

  it("registers an owned inactive historical price after environment rotation", async () => {
    process.env.STRIPE_STORAGE_HISTORICAL_OFFERS = "price_100_v0:prod_100gb_v0:100gb";
    mocks.constructEvent.mockReturnValue(
      stripeEvent("customer.subscription.updated", { id: "sub_historical" }),
    );
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_historical",
      created: 1_786_060_700,
      customer: "cus_1",
      status: "active",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
      },
      items: {
        data: [
          {
            quantity: 1,
            price: {
              id: "price_100_v0",
              product: "prod_100gb_v0",
              unit_amount: 2_000,
              currency: "usd",
              recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
            },
            current_period_start: 1_786_060_800,
            current_period_end: 1_788_739_200,
          },
        ],
      },
    });
    mocks.retrievePrice.mockResolvedValue({
      id: "price_100_v0",
      active: false,
      product: "prod_100gb_v0",
      unit_amount: 2_000,
      currency: "usd",
      type: "recurring",
      recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
    });

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.registerHistoricalBillingOffer).toHaveBeenCalledWith({
      ownershipVerified: true,
      terms: {
        kind: "storage",
        stripePriceId: "price_100_v0",
        stripeProductId: "prod_100gb_v0",
        unitAmount: 2_000,
        currency: "usd",
        recurringInterval: "month",
        recurringIntervalCount: 1,
        tier: "100gb",
      },
    });
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        stripeSubscriptionId: "sub_historical",
        billingOfferId: "offer_historical",
        status: "active",
      }),
    );
  });

  it("ignores subscriptions that do not use a configured price", async () => {
    mocks.findBillingOfferByStripePriceId.mockResolvedValue({
      id: "offer_portal_switched",
      kind: "storage",
      stripePriceId: "price_other",
      stripeProductId: "prod_other",
      unitAmount: 100,
      currency: "usd",
      recurringInterval: "month",
      recurringIntervalCount: 1,
      tier: "100gb",
      checkoutEnabled: false,
    });
    mocks.constructEvent.mockReturnValue(
      stripeEvent("customer.subscription.created", {
        id: "sub_other",
        customer: "cus_1",
        status: "active",
        metadata: {},
        items: { data: [] },
      }),
    );
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_other",
      customer: "cus_1",
      status: "active",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
      },
      items: {
        data: [
          {
            quantity: 1,
            price: {
              id: "price_other",
              product: "prod_other",
              unit_amount: 100,
              currency: "usd",
              recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
            },
          },
        ],
      },
    });

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
    expect(mocks.registerHistoricalBillingOffer).not.toHaveBeenCalled();
    expect(mocks.retrievePrice).not.toHaveBeenCalled();
  });

  it("retrieves the latest subscription when events arrive out of order", async () => {
    mocks.constructEvent.mockReturnValue(
      stripeEvent("customer.subscription.updated", {
        id: "sub_1",
        customer: "cus_1",
        status: "active",
        metadata: { planId: "storage" },
        items: {
          data: [
            {
              current_period_start: 1_783_382_400,
              current_period_end: 1_786_060_800,
            },
          ],
        },
      }),
    );
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_1",
      created: 1_780_876_800,
      customer: "cus_1",
      status: "active",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
      },
      items: {
        data: [
          {
            quantity: 1,
            price: {
              id: "price_100",
              product: "prod_100gb",
              unit_amount: 2_000,
              currency: "usd",
              recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
            },
            current_period_start: 1_786_060_800,
            current_period_end: 1_788_739_200,
          },
        ],
      },
    });

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        currentPeriodStart: new Date(1_786_060_800_000),
        currentPeriodEnd: new Date(1_788_739_200_000),
      }),
    );
  });

  it("does not fulfill a package PaymentIntent without matching ownership metadata", async () => {
    mocks.constructEvent.mockReturnValue(
      stripeEvent("payment_intent.succeeded", {
        id: "pi_unowned_package",
        customer: "cus_1",
        amount_received: 1000,
        currency: "usd",
        metadata: {
          packageId: "package-1",
          beutlApplication: "beutl-web",
          beutlUserId: "another-user",
        },
      }),
    );

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.createUserPackage).not.toHaveBeenCalled();
  });

  it("does not register a historical price without matching ownership metadata", async () => {
    mocks.constructEvent.mockReturnValue(
      stripeEvent("customer.subscription.updated", { id: "sub_unowned" }),
    );
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_unowned",
      created: 1_786_060_700,
      customer: "cus_1",
      status: "active",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "another-user",
        planId: "storage",
      },
      items: {
        data: [
          {
            quantity: 1,
            price: {
              id: "price_historical_unowned",
              product: "prod_historical_unowned",
              unit_amount: 2_000,
              currency: "usd",
              recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
            },
            current_period_start: 1_786_060_800,
            current_period_end: 1_788_739_200,
          },
        ],
      },
    });

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
    expect(mocks.retrievePrice).not.toHaveBeenCalled();
    expect(mocks.registerHistoricalBillingOffer).not.toHaveBeenCalled();
  });

  it("does not let a delayed event from an older subscription replace the current one", async () => {
    mocks.constructEvent.mockReturnValue(
      stripeEvent("customer.subscription.updated", {
        id: "sub_old",
      }),
    );
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_current",
    });
    mocks.retrieveSubscription.mockImplementation(async (id: string) => {
      if (id === "sub_current") {
        return {
          id,
          customer: "cus_1",
          created: 1_786_060_800,
          status: "active",
          metadata: {
            beutlApplication: "beutl-web",
            beutlUserId: "user-1",
            planId: "storage",
          },
          items: {
            data: [
              {
                quantity: 1,
                price: {
                  id: "price_100",
                  product: "prod_100gb",
                  unit_amount: 2_000,
                  currency: "usd",
                  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
                },
                current_period_start: 1_786_060_800,
                current_period_end: 1_788_739_200,
              },
            ],
          },
        };
      }
      return {
        id,
        customer: "cus_1",
        created: 1_780_876_800,
        status: "canceled",
        metadata: {
          beutlApplication: "beutl-web",
          beutlUserId: "user-1",
          planId: "storage",
        },
        items: {
          data: [
            {
              quantity: 1,
              price: {
                id: "price_100",
                product: "prod_100gb",
                unit_amount: 2_000,
                currency: "usd",
                recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
              },
              current_period_start: 1_780_876_800,
              current_period_end: 1_783_382_400,
            },
          ],
        },
      };
    });

    const response = await POST(webhookRequest() as never);

    expect(response.status).toBe(200);
    expect(mocks.reconcileSubscriptionObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        stripeSubscriptionId: "sub_current",
        status: "active",
      }),
    );
  });

  it("holds and idempotently restores access for a disputed invoice payment", async () => {
    const paymentIntent = {
      id: "pi_storage_invoice",
      customer: "cus_1",
      amount_received: 2_000,
      currency: "usd",
      metadata: {},
    };
    mocks.retrievePaymentIntent.mockResolvedValue(paymentIntent);
    mocks.listInvoicePayments.mockResolvedValue({
      data: [
        {
          id: "inpay_storage_1",
          invoice: "in_storage_1",
          amount_paid: 2_000,
          currency: "usd",
          status: "paid",
          payment: {
            type: "payment_intent",
            payment_intent: "pi_storage_invoice",
          },
        },
      ],
      has_more: false,
    });
    mocks.retrieveInvoice.mockResolvedValue({
      id: "in_storage_1",
      amount_paid: 2_000,
      currency: "usd",
      customer: "cus_1",
      status: "paid",
      parent: {
        subscription_details: { subscription: "sub_storage_1" },
      },
      period_start: 1_786_060_800,
      period_end: 1_788_739_200,
    });
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_storage_1",
      billingOfferId: "offer_100gb",
    });
    mocks.retrieveSubscription.mockResolvedValue({
      id: "sub_storage_1",
      created: 1_786_060_700,
      customer: "cus_1",
      status: "active",
      metadata: {
        beutlApplication: "beutl-web",
        beutlUserId: "user-1",
        planId: "storage",
        billingOfferId: "offer_100gb",
      },
      items: {
        data: [
          {
            quantity: 1,
            price: {
              id: "price_100",
              product: "prod_100gb",
              unit_amount: 2_000,
              currency: "usd",
              recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
            },
            current_period_start: 1_786_060_800,
            current_period_end: 1_788_739_200,
          },
        ],
      },
    });
    mocks.listCharges.mockResolvedValue({
      data: [
        {
          id: "ch_storage_1",
          customer: "cus_1",
          currency: "usd",
          payment_intent: "pi_storage_invoice",
        },
      ],
      has_more: false,
    });

    mocks.constructEvent.mockReturnValue(
      stripeEvent("charge.dispute.created", { id: "dp_storage_1" }),
    );
    mocks.retrieveDispute.mockResolvedValue({
      id: "dp_storage_1",
      payment_intent: "pi_storage_invoice",
      amount: 2_000,
      currency: "usd",
      status: "needs_response",
    });
    mocks.listDisputes.mockResolvedValue({
      data: [
        {
          id: "dp_storage_1",
          charge: "ch_storage_1",
          payment_intent: "pi_storage_invoice",
          amount: 2_000,
          currency: "usd",
          status: "needs_response",
        },
      ],
      has_more: false,
    });
    expect((await POST(webhookRequest() as never)).status).toBe(200);
    expect(mocks.reconcileSubscriptionEntitlementHold).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stripeSubscriptionId: "sub_storage_1",
        stripePaymentIntentId: "pi_storage_invoice",
        stripeReversalId: "dp_storage_1",
        active: true,
      }),
    );

    mocks.constructEvent.mockReturnValue(
      stripeEvent("charge.dispute.closed", { id: "dp_storage_1" }, 1_786_060_901),
    );
    mocks.retrieveDispute.mockResolvedValue({
      id: "dp_storage_1",
      payment_intent: "pi_storage_invoice",
      amount: 2_000,
      currency: "usd",
      status: "won",
    });
    mocks.listDisputes.mockResolvedValue({
      data: [
        {
          id: "dp_storage_1",
          charge: "ch_storage_1",
          payment_intent: "pi_storage_invoice",
          amount: 2_000,
          currency: "usd",
          status: "won",
        },
      ],
      has_more: false,
    });
    expect((await POST(webhookRequest() as never)).status).toBe(200);
    expect(mocks.reconcileSubscriptionEntitlementHold).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stripeReversalId: "dp_storage_1",
        status: "won",
        active: false,
      }),
    );
  });

  it("records a reversal that arrives before its subscription event", async () => {
    mockInvoicePaymentContext();
    mocks.getSubscription.mockResolvedValue({
      userId: "user-1",
      stripeSubscriptionId: "sub_previous",
      billingOfferId: "offer_100gb",
    });
    mocks.constructEvent.mockReturnValue(
      stripeEvent("refund.created", { id: "re_before_subscription" }),
    );
    const canonicalRefund = {
      id: "re_before_subscription",
      payment_intent: "pi_storage_invoice",
      amount: 2_000,
      currency: "usd",
      status: "succeeded",
    };
    mocks.retrieveRefund.mockResolvedValue(canonicalRefund);
    mocks.listRefunds.mockResolvedValue({ data: [canonicalRefund], has_more: false });

    expect((await POST(webhookRequest() as never)).status).toBe(200);

    expect(mocks.reconcileSubscriptionEntitlementHold).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        stripeSubscriptionId: "sub_storage_1",
        stripeReversalId: "re_before_subscription",
        active: true,
      }),
    );
    expect(mocks.reconcileSubscriptionObservation).not.toHaveBeenCalled();
  });

  it("does not hold an entire billing period for a partial refund", async () => {
    mockInvoicePaymentContext();
    const partialRefund = {
      id: "re_storage_partial",
      payment_intent: "pi_storage_invoice",
      amount: 400,
      currency: "usd",
      status: "succeeded",
    };
    mocks.constructEvent.mockReturnValue(stripeEvent("refund.updated", { id: partialRefund.id }));
    mocks.retrieveRefund.mockResolvedValue(partialRefund);
    mocks.listRefunds.mockResolvedValue({
      data: [partialRefund],
      has_more: false,
    });

    expect((await POST(webhookRequest() as never)).status).toBe(200);
    expect(mocks.reconcileSubscriptionEntitlementHold).toHaveBeenCalledWith(
      expect.objectContaining({
        stripeInvoiceId: "in_storage_1",
        billingPeriodStart: new Date(1_786_060_800_000),
        billingPeriodEnd: new Date(1_788_739_200_000),
        paymentAmount: 2_000,
        reversalAmount: 400,
        active: false,
      }),
    );
  });

  it("holds access for a refunded first invoice, whose period is on its lines", async () => {
    mockInvoicePaymentContext();
    // 定期請求の初回請求書。Stripe はトップレベルの period を同じ瞬間にし、実際に
    // 買われた期間は明細行だけが持つ。ここを読み落とすと、初回の全額返金が
    // 「期間の取れない請求」として黙って捨てられ、利用権が残ってしまう。
    mocks.retrieveInvoice.mockResolvedValue({
      id: "in_storage_1",
      amount_paid: 2_000,
      currency: "usd",
      customer: "cus_1",
      status: "paid",
      parent: {
        subscription_details: { subscription: "sub_storage_1" },
      },
      period_start: 1_786_060_800,
      period_end: 1_786_060_800,
      lines: {
        data: [
          {
            period: { start: 1_786_060_800, end: 1_788_739_200 },
          },
        ],
      },
    });
    mocks.constructEvent.mockReturnValue(stripeEvent("refund.created", { id: "re_storage_first" }));
    const refund = {
      id: "re_storage_first",
      payment_intent: "pi_storage_invoice",
      amount: 2_000,
      currency: "usd",
      status: "succeeded",
    };
    mocks.retrieveRefund.mockResolvedValue(refund);
    mocks.listRefunds.mockResolvedValue({ data: [refund], has_more: false });

    expect((await POST(webhookRequest() as never)).status).toBe(200);
    expect(mocks.reconcileSubscriptionEntitlementHold).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stripeSubscriptionId: "sub_storage_1",
        stripeReversalKind: "refund",
        stripeReversalId: "re_storage_first",
        billingPeriodStart: new Date(1_786_060_800 * 1_000),
        billingPeriodEnd: new Date(1_788_739_200 * 1_000),
        active: true,
      }),
    );
  });

  it("holds access for a refund and restores it when the refund fails", async () => {
    mockInvoicePaymentContext();
    mocks.constructEvent.mockReturnValue(stripeEvent("refund.created", { id: "re_storage_1" }));
    const pendingRefund = {
      id: "re_storage_1",
      payment_intent: "pi_storage_invoice",
      amount: 2_000,
      currency: "usd",
      status: "pending",
    };
    mocks.retrieveRefund.mockResolvedValue(pendingRefund);
    mocks.listRefunds.mockResolvedValue({ data: [pendingRefund], has_more: false });

    expect((await POST(webhookRequest() as never)).status).toBe(200);
    expect(mocks.reconcileSubscriptionEntitlementHold).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stripeSubscriptionId: "sub_storage_1",
        stripeReversalKind: "refund",
        stripeReversalId: "re_storage_1",
        status: "pending",
        active: true,
      }),
    );

    mocks.constructEvent.mockReturnValue(
      stripeEvent("refund.failed", { id: "re_storage_1" }, 1_786_060_901),
    );
    const failedRefund = {
      id: "re_storage_1",
      payment_intent: "pi_storage_invoice",
      amount: 2_000,
      currency: "usd",
      status: "failed",
    };
    mocks.retrieveRefund.mockResolvedValue(failedRefund);
    mocks.listRefunds.mockResolvedValue({ data: [failedRefund], has_more: false });

    expect((await POST(webhookRequest() as never)).status).toBe(200);
    expect(mocks.reconcileSubscriptionEntitlementHold).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stripeReversalKind: "refund",
        stripeReversalId: "re_storage_1",
        status: "failed",
        active: false,
      }),
    );
  });

  it("holds a multi-payment invoice only while all paid value is reversed", async () => {
    const { refundsByPaymentIntent } = mockMultiPaymentInvoice();
    const firstRefund = {
      id: "re_storage_1",
      payment_intent: "pi_storage_1",
      amount: 1_000,
      currency: "usd",
      status: "succeeded",
    };
    refundsByPaymentIntent.set("pi_storage_1", [firstRefund]);
    mocks.constructEvent.mockReturnValue(stripeEvent("refund.created", { id: firstRefund.id }));

    expect((await POST(webhookRequest() as never)).status).toBe(200);
    expect(mocks.reconcileSubscriptionEntitlementHold).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stripeInvoiceId: "in_storage_1",
        paymentAmount: 2_000,
        reversalAmount: 1_000,
        active: false,
      }),
    );

    const secondRefund = {
      id: "re_storage_2",
      payment_intent: "pi_storage_2",
      amount: 1_000,
      currency: "usd",
      status: "pending",
    };
    refundsByPaymentIntent.set("pi_storage_2", [secondRefund]);
    mocks.constructEvent.mockReturnValue(
      stripeEvent("refund.created", { id: secondRefund.id }, 1_786_060_901),
    );

    expect((await POST(webhookRequest() as never)).status).toBe(200);
    expect(mocks.reconcileSubscriptionEntitlementHold).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stripePaymentIntentId: "pi_storage_2",
        paymentAmount: 2_000,
        reversalAmount: 2_000,
        active: true,
      }),
    );

    const failedSecondRefund = { ...secondRefund, status: "failed" };
    refundsByPaymentIntent.set("pi_storage_2", [failedSecondRefund]);
    mocks.constructEvent.mockReturnValue(
      stripeEvent("refund.failed", { id: secondRefund.id }, 1_786_060_902),
    );

    expect((await POST(webhookRequest() as never)).status).toBe(200);
    expect(mocks.reconcileSubscriptionEntitlementHold).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stripePaymentIntentId: "pi_storage_2",
        paymentAmount: 2_000,
        reversalAmount: 1_000,
        status: "failed",
        active: false,
      }),
    );
    expect(mocks.listInvoicePayments).toHaveBeenCalledWith({
      invoice: "in_storage_1",
      status: "paid",
      limit: 100,
      starting_after: "inpay_storage_1",
    });
  });

  it.each([
    ["customer", { customer: "cus_other", currency: "usd" }],
    ["currency", { customer: "cus_1", currency: "eur" }],
  ])(
    "does not change a hold when another invoice payment has a mismatched %s",
    async (_field, mismatchedPayment) => {
      const { paymentIntents, refundsByPaymentIntent } = mockMultiPaymentInvoice();
      paymentIntents.set("pi_storage_2", {
        ...paymentIntents.get("pi_storage_2")!,
        ...mismatchedPayment,
      });
      const refund = {
        id: "re_storage_validation",
        payment_intent: "pi_storage_1",
        amount: 1_000,
        currency: "usd",
        status: "succeeded",
      };
      refundsByPaymentIntent.set("pi_storage_1", [refund]);
      mocks.constructEvent.mockReturnValue(stripeEvent("refund.created", { id: refund.id }));

      expect((await POST(webhookRequest() as never)).status).toBe(200);
      expect(mocks.reconcileSubscriptionEntitlementHold).not.toHaveBeenCalled();
    },
  );
});
