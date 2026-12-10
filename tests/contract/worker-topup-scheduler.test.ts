import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  events: [] as string[],
  callOrder: [] as string[],
  tick: 0,
  duplicate: vi.fn(),
  packageRefunds: vi.fn(),
  cleanup: vi.fn(),
  storage: vi.fn(),
  multipartStorage: vi.fn(),
  jobs: vi.fn(),
  deletedJobs: vi.fn(),
  topUpRefunds: vi.fn(),
  customer: vi.fn(),
  billing: vi.fn(),
}));

vi.mock("../../packages/api/src/ai/reconcile-jobs", () => ({
  reconcileAiJobs: mocks.jobs,
}));
vi.mock("../../packages/api/src/stripe-customer-provisioning", () => ({
  reconcileStripeCustomerProvisioning: mocks.customer,
}));
vi.mock("../../packages/api/src/storage-uploads", () => ({
  abandonStaleStorageUploads: mocks.storage,
  reconcileStorageMultipartCleanups: mocks.multipartStorage,
}));
vi.mock("../../packages/api/src/ai/remote-job-cleanup", () => ({
  reconcileDeletedAccountRemoteJobs: mocks.deletedJobs,
}));
vi.mock("../../packages/api/src/ai/billing-refunds", () => ({
  reconcileBillingRefunds: mocks.billing,
}));
vi.mock("../../packages/api/src/ai/top-up-refunds", () => ({
  reconcileTopUpRefunds: mocks.topUpRefunds,
}));
vi.mock("../../packages/api/src/ai/package-payment-refunds", () => ({
  reconcilePackagePaymentRefunds: mocks.packageRefunds,
}));
vi.mock("../../packages/api/src/ai/topup-duplicate-refunds", () => ({
  reconcileTopUpDuplicateRefunds: mocks.duplicate,
}));
vi.mock("../../packages/api/src/ai/stripe-checkout-cleanups", () => ({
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

async function runScheduled(tick: number) {
  mocks.tick = tick;
  let pending!: Promise<unknown>;
  await worker.scheduled({ scheduledTime: Date.parse(`2026-08-25T00:0${tick}:00.000Z`) }, env, {
    waitUntil: (promise) => {
      pending = promise;
    },
  });
  await pending;
}

describe("worker scheduled refund/cleanup dependency", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.events.length = 0;
    mocks.callOrder.length = 0;
    mocks.tick = 0;
    for (const fn of [
      mocks.storage,
      mocks.multipartStorage,
      mocks.jobs,
      mocks.deletedJobs,
      mocks.topUpRefunds,
      mocks.customer,
      mocks.billing,
    ]) {
      fn.mockResolvedValue({ inspected: 0, interventionRequired: 0 });
    }
    mocks.packageRefunds.mockImplementation(async () => {
      mocks.callOrder.push("package");
      mocks.events.push(`package:start:${mocks.tick}`);
      return { inspected: 0, interventionRequired: 0 };
    });
  });

  it("settles duplicate refunds before cleanup in the same scheduled invocation", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    let refundState: "none" | "settled" = "none";
    let resolutionState: "none" | "pending" | "resolved" = "none";
    mocks.duplicate.mockImplementation(async () => {
      mocks.callOrder.push("duplicate");
      mocks.events.push(`duplicate:start:${mocks.tick}`);
      if (mocks.tick === 1) {
        resolutionState = "pending";
        mocks.events.push("duplicate:schedule");
      } else {
        refundState = "settled";
        mocks.events.push("duplicate:settled");
      }
      return {
        inspected: 1,
        completed: mocks.tick === 2 ? 1 : 0,
        pending: mocks.tick === 1 ? 1 : 0,
        interventionRequired: 0,
      };
    });
    mocks.cleanup.mockImplementation(async () => {
      mocks.callOrder.push("cleanup");
      mocks.events.push(`cleanup:start:${mocks.tick}`);
      if (refundState === "settled") {
        resolutionState = "resolved";
        mocks.events.push("cleanup:bind");
      } else {
        mocks.events.push("cleanup:pending");
      }
      return {
        inspected: 1,
        completed: resolutionState === "resolved" ? 1 : 0,
        pending: resolutionState === "pending" ? 1 : 0,
        interventionRequired: 0,
        detachedInspected: 1,
        detachedRecovered: resolutionState === "resolved" ? 1 : 0,
        detachedPending: resolutionState === "pending" ? 1 : 0,
        detachedIntervention: 0,
      };
    });

    await runScheduled(1);
    expect(resolutionState).toBe("pending");
    expect(mocks.events).toEqual(expect.arrayContaining(["duplicate:schedule", "cleanup:pending"]));

    mocks.events.length = 0;
    mocks.callOrder.length = 0;
    await runScheduled(2);
    expect(refundState).toBe("settled");
    expect(resolutionState).toBe("resolved");
    expect(mocks.events.indexOf("duplicate:settled")).toBeGreaterThanOrEqual(0);
    expect(mocks.events.indexOf("cleanup:bind")).toBeGreaterThan(
      mocks.events.indexOf("duplicate:settled"),
    );
    expect(mocks.events.indexOf("package:start:2")).toBeLessThan(
      mocks.events.indexOf("cleanup:start:2"),
    );
    expect(mocks.callOrder.indexOf("cleanup")).toBeGreaterThan(
      mocks.callOrder.indexOf("duplicate"),
    );
    expect(mocks.callOrder.indexOf("cleanup")).toBeGreaterThan(mocks.callOrder.indexOf("package"));
    const log = logSpy.mock.calls.at(-1);
    expect(log?.[1]).toMatchObject({
      topUpDuplicateRefunds: expect.any(Object),
      stripeCheckoutCleanups: expect.any(Object),
    });
    vi.restoreAllMocks();
  });

  it("passes the resolved Stripe secret to scheduled reconcilers", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "old");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const pending: Promise<unknown>[] = [];
    const get = vi.fn(async () => "sk_store_scheduler");
    await worker.scheduled(
      { scheduledTime: 0 },
      { ...env, STRIPE_SECRET_KEY: { get } },
      {
        waitUntil: (task) => {
          pending.push(task);
        },
      },
    );
    await Promise.all(pending);
    for (const fn of [
      mocks.duplicate,
      mocks.packageRefunds,
      mocks.topUpRefunds,
      mocks.customer,
      mocks.cleanup,
      mocks.billing,
    ]) {
      expect(fn).toHaveBeenCalledWith(new Date(0), "sk_store_scheduler");
    }
    expect(get).toHaveBeenCalledOnce();
  });

  it("resolves only maintenance credentials, so unavailable login and webhook secrets do not stop cron", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const required = [
      "STRIPE_SECRET_KEY",
      "OPENROUTER_API_KEY",
      "VERCEL_AI_GATEWAY_API_KEY",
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
    const pending: Promise<unknown>[] = [];
    await worker.scheduled(
      { scheduledTime: 0 },
      { ...env, ...secrets },
      {
        waitUntil: (task) => {
          pending.push(task);
        },
      },
    );
    await Promise.all(pending);
    for (const name of WORKER_SECRET_NAMES) {
      expect(secrets[name].get).toHaveBeenCalledTimes(required.includes(name) ? 1 : 0);
    }
    expect(mocks.jobs).toHaveBeenCalledOnce();
    expect(mocks.storage).toHaveBeenCalledOnce();
    expect(mocks.duplicate).toHaveBeenCalledWith(new Date(0), "resolved-STRIPE_SECRET_KEY");
  });
});
