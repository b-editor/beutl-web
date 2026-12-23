import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  packageRefunds: vi.fn(),
  cleanup: vi.fn(),
  storageUploads: vi.fn(),
  multipartStorage: vi.fn(),
  storedObjects: vi.fn(),
  customer: vi.fn(),
  billing: vi.fn(),
}));

vi.mock("../../packages/api/src/stripe-customer-provisioning", () => ({
  reconcileStripeCustomerProvisioning: mocks.customer,
}));
vi.mock("../../packages/api/src/storage-uploads", () => ({
  abandonStaleStorageUploads: mocks.storageUploads,
  reconcileStorageMultipartCleanups: mocks.multipartStorage,
}));
vi.mock("../../packages/api/src/storage/cleanup", () => ({
  reconcileStorageCleanups: mocks.storedObjects,
}));
vi.mock("../../packages/api/src/billing/billing-refunds", () => ({
  reconcileBillingRefunds: mocks.billing,
}));
vi.mock("../../packages/api/src/billing/package-payment-refunds", () => ({
  reconcilePackagePaymentRefunds: mocks.packageRefunds,
}));
vi.mock("../../packages/api/src/billing/stripe-checkout-cleanups", () => ({
  reconcileStripeCheckoutCleanups: mocks.cleanup,
}));

vi.mock("@beutl/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@beutl/db")>()),
  cleanupExpiredAuthVerifications: vi.fn(async () => ({ count: 0 })),
}));

import worker, { type Env } from "../../packages/api/src/runtime";
import { WORKER_SECRET_NAMES } from "../../packages/api/src/worker-secrets";

const env = {
  BEUTL_DATABASE_HYPERDRIVE: { connectionString: "postgres://scheduler-test" },
  STRIPE_SECRET_KEY: "sk_test_scheduler",
} satisfies Env;

async function runScheduled(bindings: Parameters<typeof worker.scheduled>[1] = env) {
  const pending: Promise<unknown>[] = [];
  await worker.scheduled({ scheduledTime: 0 }, bindings, {
    waitUntil: (task) => {
      pending.push(task);
    },
  });
  await Promise.all(pending);
}

describe("worker scheduled maintenance", () => {
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    for (const fn of Object.values(mocks)) {
      fn.mockResolvedValue({ inspected: 0, interventionRequired: 0 });
    }
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("settles package refunds before cleanup in the same scheduled invocation", async () => {
    const order: string[] = [];
    const refunds = Promise.withResolvers<void>();
    mocks.packageRefunds.mockImplementation(async () => {
      order.push("refunds:start");
      await refunds.promise;
      order.push("refunds:settled");
      return { inspected: 1, interventionRequired: 0 };
    });
    mocks.billing.mockImplementation(async () => {
      order.push("billing");
      // Unrelated work does not wait for the refunds; the cleanup does.
      refunds.resolve();
      return { inspected: 0, interventionRequired: 0 };
    });
    mocks.cleanup.mockImplementation(async () => {
      order.push("cleanup");
      return { inspected: 1, interventionRequired: 0, detachedIntervention: 0 };
    });

    await runScheduled();

    expect(order).toEqual(["refunds:start", "billing", "refunds:settled", "cleanup"]);
    expect(logSpy.mock.calls.at(-1)?.[1]).toMatchObject({
      packagePaymentRefunds: expect.any(Object),
      storageCleanups: expect.any(Object),
      stripeCheckoutCleanups: expect.any(Object),
    });
  });

  it("passes the resolved Stripe secret to scheduled reconcilers", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "old");
    const get = vi.fn(async () => "sk_store_scheduler");
    await runScheduled({ ...env, STRIPE_SECRET_KEY: { get } });
    for (const fn of [mocks.packageRefunds, mocks.customer, mocks.cleanup, mocks.billing]) {
      expect(fn).toHaveBeenCalledWith(new Date(0), "sk_store_scheduler");
    }
    expect(get).toHaveBeenCalledOnce();
  });

  it("resolves only maintenance credentials, so unavailable login and webhook secrets do not stop cron", async () => {
    const required = [
      "STRIPE_SECRET_KEY",
      "BEUTL_S3_ACCESS_KEY_ID",
      "BEUTL_S3_SECRET_ACCESS_KEY",
      "BEUTL_S3_SESSION_TOKEN",
    ];
    const secrets = Object.fromEntries(
      WORKER_SECRET_NAMES.map((name) => [
        name,
        {
          get: vi.fn(async () => {
            if (!required.includes(name)) throw new Error("unavailable unrelated secret");
            return `resolved-${name}`;
          }),
        },
      ]),
    );
    await runScheduled({ ...env, ...secrets });
    for (const name of WORKER_SECRET_NAMES) {
      expect(secrets[name].get).toHaveBeenCalledTimes(required.includes(name) ? 1 : 0);
    }
    expect(mocks.storageUploads).toHaveBeenCalledOnce();
    expect(mocks.multipartStorage).toHaveBeenCalledOnce();
    expect(mocks.storedObjects).toHaveBeenCalledExactlyOnceWith(new Date(0));
    expect(mocks.billing).toHaveBeenCalledWith(new Date(0), "resolved-STRIPE_SECRET_KEY");
  });
});
