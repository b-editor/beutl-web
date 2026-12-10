import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { AiModelChargeCapabilities } from "@beutl/core";
import { consumeUsage, setDbProvider, upsertAiOperationModel, upsertSubscription } from "@beutl/db";
import {
  getEntitlements,
  getEntitlementSummary,
  loadAiModelCatalog,
  aiCapabilityKey,
} from "@beutl/api";
import { createInMemoryPrisma } from "../stubs/in-memory-prisma";

const USER_ID = "entitlements-user";
const PERIOD_START = new Date(Date.now() - 24 * 60 * 60 * 1_000);
const PERIOD_END = new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000);
const MONTHLY_LIMIT = 500;
// The built-in Veo model costs 40 units a second and supports 4/6/8 seconds.
const VIDEO_UNIT_PRICE = 40;
const VIDEO_MINIMUM_SECONDS = 4;

describe("AI entitlements", () => {
  let state: ReturnType<typeof createInMemoryPrisma>["state"];
  let prisma: ReturnType<typeof createInMemoryPrisma>["prisma"];

  beforeEach(() => {
    const memory = createInMemoryPrisma();
    state = memory.state;
    prisma = memory.prisma;
    setDbProvider(async () => prisma as never);
  });

  // Keyed the way the loader keys it: by provider and id together, because a
  // model id alone does not identify an endpoint.
  const videoCapabilities = new Map([
    [aiCapabilityKey("openrouter", "google/veo-3.1"), { durations: [4, 6, 8] }],
  ]);

  const readEntitlements = (
    capabilities: ReadonlyMap<string, AiModelChargeCapabilities> = videoCapabilities,
  ) => getEntitlements(USER_ID, { videoCapabilities: capabilities });

  async function activatePro() {
    await upsertSubscription({
      userId: USER_ID,
      stripeSubscriptionId: "sub_entitlements",
      status: "active",
      planId: "pro",
      billingOfferId: "offer_pro_test",
      currentPeriodStart: PERIOD_START,
      currentPeriodEnd: PERIOD_END,
      cancelAt: null,
    });
  }

  it("opens no ledger row for someone who only looked", async () => {
    const entitlements = await readEntitlements();

    expect(entitlements.canUseAi).toBe(false);
    expect(entitlements.balance.additionalCredits).toBe(0);
    // A signed-in visitor to any page that shows an allowance reaches this, and
    // the rows it used to create counted as accounts in the admin reports.
    expect(state.creditAccounts.size).toBe(0);
  });

  it("reads account summary without loading provider or model availability", async () => {
    await activatePro();
    const catalogRead = vi
      .spyOn(prisma.aiOperationModel, "findMany")
      .mockRejectedValue(new Error("model catalog must not be loaded"));

    const summary = await getEntitlementSummary(USER_ID);

    expect(summary.canUseAi).toBe(true);
    expect(summary.plan).toBe("pro");
    expect(summary.balance.monthlyUsage.remainingPercent).toBe(100);
    expect(catalogRead).not.toHaveBeenCalled();
    expect(summary).not.toHaveProperty("availability");
    expect(summary).not.toHaveProperty("modelAvailability");
  });

  it("does not use an interactive transaction for account presentation", async () => {
    await activatePro();
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValue(
      Object.assign(new Error("Unable to start a transaction in time"), {
        code: "P2028",
      }),
    );

    const summary = await getEntitlementSummary(USER_ID, {
      prisma: prisma as never,
    });

    expect(summary.canUseAi).toBe(true);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("does not use an interactive transaction for full AI presentation", async () => {
    await activatePro();
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValue(
      Object.assign(new Error("Unable to start a transaction in time"), {
        code: "P2028",
      }),
    );

    const entitlements = await readEntitlements();

    expect(entitlements.canUseAi).toBe(true);
    expect(entitlements.modelAvailability["video.generate"]).toBeDefined();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("uses an explicitly supplied client without resolving the provider", async () => {
    await activatePro();
    setDbProvider(async () => {
      throw new Error("the configured provider must not be used");
    });

    const summary = await getEntitlementSummary(USER_ID, {
      prisma: prisma as never,
    });

    expect(summary.canUseAi).toBe(true);
  });

  it("uses an explicitly supplied client for full AI presentation", async () => {
    await activatePro();
    setDbProvider(async () => {
      throw new Error("the configured provider must not be used");
    });

    const entitlements = await getEntitlements(USER_ID, {
      prisma: prisma as never,
      videoCapabilities,
    });

    expect(entitlements.canUseAi).toBe(true);
  });

  it("reuses a Server Component's in-flight model catalog", async () => {
    await activatePro();
    const catalog = await loadAiModelCatalog({ prisma: prisma as never });
    const catalogRead = vi
      .spyOn(prisma.aiOperationModel, "findMany")
      .mockRejectedValue(new Error("model catalog must not be loaded twice"));

    const entitlements = await getEntitlements(USER_ID, {
      catalog: Promise.resolve(catalog),
      prisma: prisma as never,
      videoCapabilities: Promise.resolve(videoCapabilities),
    });

    expect(entitlements.canUseAi).toBe(true);
    expect(catalogRead).not.toHaveBeenCalled();
  });

  it("keeps summary fields identical to the full entitlement response", async () => {
    await activatePro();
    await consumeUsage({
      userId: USER_ID,
      amount: 125,
      monthlyUsageLimit: MONTHLY_LIMIT,
      usagePeriod: { start: PERIOD_START, end: PERIOD_END },
      aiJobId: "entitlements-summary-parity",
    });

    const summary = await getEntitlementSummary(USER_ID);
    const full = await readEntitlements();
    const { availability: _availability, modelAvailability: _models, ...base } = full;

    expect(summary).toEqual(base);
  });

  it("uses a supplied model catalog without reading it again", async () => {
    await activatePro();
    const catalog = await loadAiModelCatalog();
    const catalogRead = vi
      .spyOn(prisma.aiOperationModel, "findMany")
      .mockRejectedValue(new Error("model catalog must not be loaded twice"));

    const entitlements = await getEntitlements(USER_ID, {
      videoCapabilities,
      catalog,
    });

    const imageModel = catalog.getDefault("image.generate").modelId;
    expect(entitlements.modelAvailability["image.generate"][imageModel]).toBe(true);
    expect(catalogRead).not.toHaveBeenCalled();
  });

  it("keeps advisory availability open while any fractional unit remains", async () => {
    await activatePro();
    // Less than four seconds of allowance cannot start the shortest valid clip.
    await consumeUsage({
      userId: USER_ID,
      amount: MONTHLY_LIMIT - VIDEO_UNIT_PRICE * VIDEO_MINIMUM_SECONDS + 1,
      monthlyUsageLimit: MONTHLY_LIMIT,
      usagePeriod: { start: PERIOD_START, end: PERIOD_END },
      aiJobId: "entitlements-video-setup",
    });

    const short = await readEntitlements();
    expect(short.availability["video.generate"]).toBe(true);
    // Operations billed per request are unaffected by the video minimum.
    expect(short.availability["image.edit.remove_background"]).toBe(true);

    const memory = createInMemoryPrisma();
    state = memory.state;
    setDbProvider(async () => memory.prisma as never);
    await activatePro();
    await consumeUsage({
      userId: USER_ID,
      amount: MONTHLY_LIMIT - VIDEO_UNIT_PRICE * VIDEO_MINIMUM_SECONDS,
      monthlyUsageLimit: MONTHLY_LIMIT,
      usagePeriod: { start: PERIOD_START, end: PERIOD_END },
      aiJobId: "entitlements-video-setup",
    });

    const exact = await readEntitlements();
    expect(exact.availability["video.generate"]).toBe(true);

    const fractionalMemory = createInMemoryPrisma();
    state = fractionalMemory.state;
    setDbProvider(async () => fractionalMemory.prisma as never);
    await activatePro();
    await consumeUsage({
      userId: USER_ID,
      amount: MONTHLY_LIMIT - 0.25,
      monthlyUsageLimit: MONTHLY_LIMIT,
      usagePeriod: { start: PERIOD_START, end: PERIOD_END },
      aiJobId: "entitlements-fractional-remainder",
    });

    const fractional = await readEntitlements();
    expect(fractional.availability["image.generate"]).toBe(true);
  });

  it("disables AI entitlements while account deletion is authorized", async () => {
    await activatePro();
    state.accountDeletionIntents.set("delete-intent", {
      identifier: "entitlements-user@example.com",
      tokenHash: "delete-token-hash",
      userId: USER_ID,
      stripeCustomerId: null,
      authorizedAt: new Date(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1_000),
    });

    const entitlements = await readEntitlements();

    expect(entitlements.canUseAi).toBe(false);
    expect(entitlements.plan).toBeNull();
    expect(entitlements.availability["image.generate"]).toBe(false);
  });

  it.each(["video.generate", "video.extend", "video.motion"])(
    "leaves request-specific quoting for each %s model to submission",
    async (operation) => {
      await activatePro();
      for (const [modelId, sortOrder] of [
        ["video/short", 0],
        ["video/long", 1],
      ] as const) {
        await upsertAiOperationModel({
          operation,
          modelId,
          priceUnits: VIDEO_UNIT_PRICE,
          displayName: null,
          sortOrder,
          enabled: true,
          updatedBy: "admin-1",
        });
      }
      await consumeUsage({
        userId: USER_ID,
        amount: MONTHLY_LIMIT - VIDEO_UNIT_PRICE * 3,
        monthlyUsageLimit: MONTHLY_LIMIT,
        usagePeriod: { start: PERIOD_START, end: PERIOD_END },
        aiJobId: "entitlements-video-model-minimum",
      });

      const entitlements = await readEntitlements(
        new Map([
          [aiCapabilityKey("openrouter", "video/short"), { durations: [2, 4] }],
          [aiCapabilityKey("openrouter", "video/long"), { durations: [5, 8] }],
        ]),
      );

      expect(entitlements.modelAvailability[operation]).toEqual({
        "video/short": true,
        "video/long": true,
      });
      expect(entitlements.availability[operation]).toBe(true);
    },
  );

  it.each(["video.extend", "video.motion"])(
    "keeps %s advisory availability independent of an old fixed price",
    async (operation) => {
      await activatePro();
      await upsertAiOperationModel({
        operation,
        modelId: "video/shared-id",
        provider: "vercel-gateway",
        priceUnits: VIDEO_UNIT_PRICE,
        displayName: null,
        sortOrder: 0,
        enabled: true,
        updatedBy: "admin-1",
      });
      const capabilities = new Map([
        [aiCapabilityKey("openrouter", "video/shared-id"), { durations: [1] }],
        [aiCapabilityKey("vercel-gateway", "video/shared-id"), { durations: [8, 5] }],
      ]);
      await consumeUsage({
        userId: USER_ID,
        amount: MONTHLY_LIMIT - VIDEO_UNIT_PRICE * 5,
        monthlyUsageLimit: MONTHLY_LIMIT,
        usagePeriod: { start: PERIOD_START, end: PERIOD_END },
        aiJobId: "entitlements-source-video-exact",
      });

      const exact = await readEntitlements(capabilities);
      expect(exact.availability[operation]).toBe(true);
      expect(exact.modelAvailability[operation]["video/shared-id"]).toBe(true);

      await consumeUsage({
        userId: USER_ID,
        amount: 1,
        monthlyUsageLimit: MONTHLY_LIMIT,
        usagePeriod: { start: PERIOD_START, end: PERIOD_END },
        aiJobId: "entitlements-source-video-short",
      });

      const short = await readEntitlements(capabilities);
      expect(short.availability[operation]).toBe(true);
      expect(short.modelAvailability[operation]["video/shared-id"]).toBe(true);
    },
  );

  it.each([5, 4.1, null, undefined])(
    "quotes edit source minimum %s when the request is submitted",
    async (minSourceVideoSeconds) => {
      await activatePro();
      await upsertAiOperationModel({
        operation: "video.edit",
        modelId: "video/editor",
        provider: "vercel-gateway",
        priceUnits: VIDEO_UNIT_PRICE,
        displayName: null,
        sortOrder: 0,
        enabled: true,
        updatedBy: "admin-1",
      });
      const capabilities = new Map<string, AiModelChargeCapabilities>([
        [
          aiCapabilityKey("openrouter", "video/editor"),
          { durations: [1], minSourceVideoSeconds: 1 },
        ],
        [
          aiCapabilityKey("vercel-gateway", "video/editor"),
          { durations: [], minSourceVideoSeconds },
        ],
      ]);
      const minimumCharge = VIDEO_UNIT_PRICE * Math.ceil(minSourceVideoSeconds ?? 1);
      await consumeUsage({
        userId: USER_ID,
        amount: MONTHLY_LIMIT - minimumCharge,
        monthlyUsageLimit: MONTHLY_LIMIT,
        usagePeriod: { start: PERIOD_START, end: PERIOD_END },
        aiJobId: "entitlements-edit-exact",
      });

      const exact = await readEntitlements(capabilities);
      expect(exact.availability["video.edit"]).toBe(true);
      expect(exact.modelAvailability["video.edit"]["video/editor"]).toBe(true);

      await consumeUsage({
        userId: USER_ID,
        amount: 1,
        monthlyUsageLimit: MONTHLY_LIMIT,
        usagePeriod: { start: PERIOD_START, end: PERIOD_END },
        aiJobId: "entitlements-edit-short",
      });

      const short = await readEntitlements(capabilities);
      expect(short.availability["video.edit"]).toBe(true);
      expect(short.modelAvailability["video.edit"]["video/editor"]).toBe(true);
    },
  );

  it("says which models are affordable, and calls the operation available if any is", async () => {
    await activatePro();
    for (const [modelId, priceUnits, sortOrder] of [
      ["cheap/model", 10, 0],
      ["dear/model", 400, 1],
    ] as const) {
      await upsertAiOperationModel({
        operation: "image.generate",
        modelId,
        priceUnits,
        displayName: null,
        sortOrder,
        enabled: true,
        updatedBy: "admin-1",
      });
    }
    await consumeUsage({
      userId: USER_ID,
      amount: MONTHLY_LIMIT - 100,
      monthlyUsageLimit: MONTHLY_LIMIT,
      usagePeriod: { start: PERIOD_START, end: PERIOD_END },
      aiJobId: "entitlements-model-setup",
    });

    const entitlements = await readEntitlements();

    expect(entitlements.modelAvailability["image.generate"]).toEqual({
      "cheap/model": true,
      "dear/model": true,
    });
    // Being unable to afford the dearest model is not the same as being unable
    // to generate an image at all.
    expect(entitlements.availability["image.generate"]).toBe(true);
  });

  it("reports every model as unavailable without a plan", async () => {
    await upsertAiOperationModel({
      operation: "image.generate",
      modelId: "cheap/model",
      priceUnits: 1,
      displayName: null,
      sortOrder: 0,
      enabled: true,
      updatedBy: "admin-1",
    });

    const entitlements = await readEntitlements();

    expect(entitlements.modelAvailability["image.generate"]).toEqual({
      "cheap/model": false,
    });
    expect(entitlements.availability["image.generate"]).toBe(false);
  });
});
