import { describe, expect, it } from "vite-plus/test";
import {
  buildBillingHistory,
  packagePaymentReversalTranslationKey,
} from "../../apps/web/src/lib/billing-history";

describe("billing history presentation", () => {
  it("labels revoked package payments without hiding the money-in record", () => {
    expect(
      packagePaymentReversalTranslationKey({
        revokedAt: new Date("2026-08-11T00:00:00.000Z"),
      }),
    ).toBe("account:billing.paymentReversed");
  });

  it("leaves active package payments unmarked", () => {
    expect(packagePaymentReversalTranslationKey({ revokedAt: null })).toBeNull();
  });
});

// Echoes the key back with its interpolation so assertions stay readable and the
// builder can be checked without loading i18next.
const t = (key: string, options?: Record<string, unknown>) =>
  options ? `${key}:${JSON.stringify(options)}` : key;

const PACKAGE = {
  name: "package-x",
  displayName: "Package X",
  user: { name: "seller", Profile: { displayName: "Seller Name", userName: "seller-profile" } },
};

function packagePayment(overrides: Record<string, unknown> = {}) {
  return {
    id: "history-1",
    paymentId: "pi_package_1",
    packageId: "package-1",
    stripePaymentAmount: 500,
    stripeCurrency: "jpy",
    revokedAt: null,
    createdAt: new Date("2026-07-02T00:00:00.000Z"),
    ...overrides,
  };
}

function subscriptionPayment(overrides: Record<string, unknown> = {}) {
  return {
    id: "in_1",
    tier: "100gb" as const,
    paidAt: new Date("2026-08-01T00:00:00.000Z"),
    periodStart: new Date("2026-08-01T00:00:00.000Z"),
    periodEnd: new Date("2026-09-01T00:00:00.000Z"),
    amount: { value: 2_000, currency: "jpy" },
    refundedAmount: 0,
    disputed: false,
    document: { url: "https://invoice.stripe.com/in_1", kind: "invoice" as const },
    ...overrides,
  };
}

function build({
  subscriptionPayments = [],
  payments = [],
  packages = [["package-1", PACKAGE]] as [string, typeof PACKAGE][],
  documents = [] as [string, { url: string; kind: "invoice" | "receipt" }][],
  lang = "ja",
}: {
  subscriptionPayments?: ReturnType<typeof subscriptionPayment>[];
  payments?: ReturnType<typeof packagePayment>[];
  packages?: [string, typeof PACKAGE][];
  documents?: [string, { url: string; kind: "invoice" | "receipt" }][];
  lang?: string;
} = {}) {
  return buildBillingHistory({
    subscriptionPayments,
    payments,
    packagesById: new Map(packages),
    documentByPaymentIntentId: new Map(documents),
    t,
    lang,
  });
}

describe("buildBillingHistory", () => {
  it("merges subscription and package payments newest first", () => {
    const entries = build({
      subscriptionPayments: [subscriptionPayment()],
      payments: [packagePayment()],
    });

    expect(entries.map((entry) => entry.kind)).toEqual(["subscription", "package"]);
  });

  it("names a subscription payment by plan and tier, with its period", () => {
    const [entry] = build({ subscriptionPayments: [subscriptionPayment()] });

    expect(entry.product).toBe(
      'account:billing.productTier:{"product":"account:billing.storageProductName","tier":"account:billing.storageTier.100gb"}',
    );
    expect(entry.detail).toBe(
      'account:billing.subscriptionPeriod:{"start":"2026年8月1日","end":"2026年9月1日"}',
    );
    expect(entry.amount).toEqual({ value: 2_000, currency: "jpy" });
    expect(entry.document).toEqual({
      url: "https://invoice.stripe.com/in_1",
      kind: "invoice",
    });
  });

  it("names only the plan when the invoice does not say its tier", () => {
    const [entry] = build({ subscriptionPayments: [subscriptionPayment({ tier: null })] });

    expect(entry.product).toBe("account:billing.storageProductName");
  });

  it("marks a refunded or disputed subscription payment", () => {
    const [refunded] = build({
      subscriptionPayments: [subscriptionPayment({ refundedAmount: 2_000 })],
    });
    expect(refunded.reversalNote).toBe("account:billing.paymentReversed");

    const [disputed] = build({
      subscriptionPayments: [subscriptionPayment({ disputed: true })],
    });
    expect(disputed.reversalNote).toBe("account:billing.paymentReversed");
  });

  it("reports how much a partial subscription refund returned", () => {
    const [entry] = build({
      subscriptionPayments: [subscriptionPayment({ refundedAmount: 500 })],
    });

    expect(entry.reversalNote).toBe('account:billing.paymentPartiallyRefunded:{"amount":"￥500"}');
  });

  it("links each payment to the Stripe document recorded for its charge", () => {
    const entries = build({
      payments: [packagePayment()],
      documents: [["pi_package_1", { url: "https://invoice.stripe.com/pkg", kind: "invoice" }]],
    });

    expect(entries.map((entry) => [entry.kind, entry.document?.kind ?? null])).toEqual([
      ["package", "invoice"],
    ]);
  });

  it("leaves the document empty when Stripe has none for the charge", () => {
    const [entry] = build({ payments: [packagePayment()] });

    expect(entry.document).toBeNull();
  });

  it("reads the package amount from the stored row instead of Stripe", () => {
    const [entry] = build({ payments: [packagePayment()] });

    expect(entry.amount).toEqual({ value: 500, currency: "jpy" });
    expect(entry.product).toBe("Package X");
    expect(entry.detail).toBe("Seller Name");
  });

  it("reports no amount for a payment written before amount capture", () => {
    const [entry] = build({
      payments: [packagePayment({ stripePaymentAmount: null, stripeCurrency: null })],
    });

    expect(entry.amount).toBeNull();
  });

  it("calls a payment whose package is gone a removed item", () => {
    const [entry] = build({ payments: [packagePayment()], packages: [] });

    expect(entry.product).toBe("account:billing.unknownPackage");
    expect(entry.detail).toBe("account:billing.unknownSeller");
  });

  it("falls back to the package name when it has no display name", () => {
    const [entry] = build({
      payments: [packagePayment()],
      packages: [
        ["package-1", { ...PACKAGE, displayName: null, user: { name: "seller", Profile: null } }],
      ],
    });

    expect(entry.product).toBe("package-x");
    expect(entry.detail).toBe("account:billing.unknownSeller");
  });

  it("uses the profile username for a seller whose display name is empty", () => {
    const [entry] = build({
      payments: [packagePayment()],
      packages: [
        [
          "package-1",
          {
            ...PACKAGE,
            user: {
              name: "Provider Name",
              Profile: { displayName: "", userName: "seller-profile" },
            },
          },
        ],
      ],
    });
    expect(entry.detail).toBe("seller-profile");
  });

  it("marks a revoked package payment", () => {
    const [entry] = build({
      payments: [packagePayment({ revokedAt: new Date("2026-07-05T00:00:00.000Z") })],
    });

    expect(entry.reversalNote).toBe("account:billing.paymentReversed");
  });

  it("returns an empty list when the user has never paid", () => {
    expect(build()).toEqual([]);
  });
});
