import { beforeEach, describe, expect, it } from "vite-plus/test";
import { setDbProvider, upsertAiOperationModel } from "@beutl/db";
import { loadAiModelCatalog } from "@beutl/api";
import { AI_DEFAULT_OPERATION_MODELS, AI_OPERATIONS } from "@beutl/core";
import { createInMemoryPrisma } from "../stubs/in-memory-prisma";

const OPERATION = "image.generate";

async function register(
  modelId: string,
  priceUnits: number,
  overrides: { sortOrder?: number; enabled?: boolean; displayName?: string } = {},
) {
  await upsertAiOperationModel({
    operation: OPERATION,
    modelId,
    priceUnits,
    displayName: overrides.displayName ?? null,
    sortOrder: overrides.sortOrder ?? 0,
    enabled: overrides.enabled ?? true,
    updatedBy: "admin-1",
  });
}

describe("AI model catalog", () => {
  beforeEach(() => {
    const memory = createInMemoryPrisma();
    setDbProvider(async () => memory.prisma as never);
  });

  it("offers nothing for an operation whose models an administrator turned off", async () => {
    await register("only/model", 12, { enabled: false });

    const catalog = await loadAiModelCatalog();

    // 行があって全部無効なのは「この操作を止める」という指示。組み込みモデルで
    // 埋めてしまうと、止めたはずの操作が既定のモデルで動いて課金される。
    expect(catalog.list(OPERATION)).toEqual([]);
    expect(catalog.resolve(OPERATION)).toBeNull();
    expect(catalog.resolve(OPERATION, "only/model")).toBeNull();
  });

  it("falls back to the built-in model for an operation with no rows", async () => {
    // Its own provider's key, so the modes that exist on one provider alone
    // are answered for a deployment that can actually call it.
    const previous = process.env.VERCEL_AI_GATEWAY_API_KEY;
    process.env.VERCEL_AI_GATEWAY_API_KEY = "test-key";
    try {
      const catalog = await loadAiModelCatalog();

      // The migration seeds a row per operation, so this is reached only by one
      // added in code before an administrator has registered anything.
      for (const operation of AI_OPERATIONS) {
        const entry = catalog.getDefault(operation);
        expect(entry.modelId).toBe(AI_DEFAULT_OPERATION_MODELS[operation].model);
        expect(entry.priceUnits).toBe(
          AI_DEFAULT_OPERATION_MODELS[operation].price,
        );
        expect(catalog.list(operation)).toHaveLength(1);
      }
    } finally {
      if (previous === undefined) delete process.env.VERCEL_AI_GATEWAY_API_KEY;
      else process.env.VERCEL_AI_GATEWAY_API_KEY = previous;
    }
  });

  it("offers no built-in for a mode whose only provider has no key", async () => {
    // The documented "OpenRouter alone" deployment. Upgrading adds the three
    // source-video modes to the code before any row exists for them, and their
    // built-in names Vercel AI Gateway; offering them here would put edit,
    // extend and motion on the screens where every submission fails at the
    // provider call, after the usage is reserved.
    const previous = process.env.VERCEL_AI_GATEWAY_API_KEY;
    delete process.env.VERCEL_AI_GATEWAY_API_KEY;
    try {
      const catalog = await loadAiModelCatalog();

      const gatewayOnly = AI_OPERATIONS.filter(
        (operation) =>
          AI_DEFAULT_OPERATION_MODELS[operation].provider === "vercel-gateway",
      );
      // The rule is "the built-in names its provider", not a list of names.
      // Stated here so a fourth such mode joins this test by existing.
      expect(gatewayOnly).toEqual(["video.edit", "video.extend", "video.motion"]);

      for (const operation of gatewayOnly) {
        expect(catalog.list(operation)).toEqual([]);
        expect(catalog.resolve(operation)).toBeNull();
      }
      // Everything else carries the provider that predates the column, and is
      // unaffected: a missing OpenRouter key is a deployment with no AI at
      // all, which is a different condition reported elsewhere.
      expect(catalog.list("video.generate")).toHaveLength(1);
      expect(catalog.list("image.generate")).toHaveLength(1);
    } finally {
      if (previous !== undefined) {
        process.env.VERCEL_AI_GATEWAY_API_KEY = previous;
      }
    }
  });

  it("makes the lowest sort order the default", async () => {
    await register("openai/gpt-image-1", 20, { sortOrder: 1 });
    await register("bytedance-seed/seedream-4.5", 8, { sortOrder: 0 });

    const catalog = await loadAiModelCatalog();

    expect(catalog.getDefault(OPERATION).modelId).toBe(
      "bytedance-seed/seedream-4.5",
    );
    expect(catalog.list(OPERATION).map((entry) => entry.modelId)).toEqual([
      "bytedance-seed/seedream-4.5",
      "openai/gpt-image-1",
    ]);
  });

  it("resolves a named model and refuses one that is unknown or disabled", async () => {
    await register("openai/gpt-image-1", 20);
    await register("retired/model", 30, { enabled: false, sortOrder: 1 });

    const catalog = await loadAiModelCatalog();

    expect(catalog.resolve(OPERATION, "openai/gpt-image-1")?.priceUnits).toBe(20);
    // Falling back to the default here would charge for a model the caller did
    // not ask for.
    expect(catalog.resolve(OPERATION, "retired/model")).toBeNull();
    expect(catalog.resolve(OPERATION, "never/registered")).toBeNull();
    expect(catalog.resolve(OPERATION)?.modelId).toBe("openai/gpt-image-1");
  });

  it("carries administrator-selected behavior independently of the model ID", async () => {
    await upsertAiOperationModel({
      operation: "image.generate",
      modelId: "example/new-image-model",
      provider: "vercel-gateway",
      priceUnits: 1,
      imageSizeMode: "explicit_1k",
      imageOutputTokenProfile: "grid_48_medium",
      displayName: null,
      sortOrder: 0,
      enabled: true,
      updatedBy: "admin-1",
    });
    await upsertAiOperationModel({
      operation: "video.generate",
      modelId: "example/new-video-model",
      provider: "vercel-gateway",
      priceUnits: 1,
      videoAudioRequired: true,
      displayName: null,
      sortOrder: 0,
      enabled: true,
      updatedBy: "admin-1",
    });
    const catalog = await loadAiModelCatalog();
    expect(catalog.resolve("image.generate", "example/new-image-model")).toMatchObject({
      imageSizeMode: "explicit_1k",
      imageOutputTokenProfile: "grid_48_medium",
    });
    expect(catalog.resolve("video.generate", "example/new-video-model")?.videoAudioRequired)
      .toBe(true);
  });

  it("does not claim a static cost tier for dynamically billed models", async () => {
    await register("cheap/model", 5, { sortOrder: 2 });
    await register("dear/model", 40, { sortOrder: 0 });
    await register("middling/model", 20, { sortOrder: 1 });

    const catalog = await loadAiModelCatalog();
    const tierOf = new Map(
      catalog.list(OPERATION).map((entry) => [entry.modelId, entry.costTier]),
    );

    expect([...tierOf.values()]).toEqual([null, null, null]);
  });

  it("leaves any model count untiered until a request-specific quote", async () => {
    await register("cheap/model", 5);
    await register("dear/model", 40, { sortOrder: 1 });

    const two = await loadAiModelCatalog();
    expect(two.resolve(OPERATION, "cheap/model")?.costTier).toBeNull();
    expect(two.resolve(OPERATION, "dear/model")?.costTier).toBeNull();

    // One model has nothing to be higher or lower than.
    expect(
      two.resolve("video.generate", "google/veo-3.1")?.costTier,
    ).toBeNull();
  });

  it("shows the model id when no display name was given", async () => {
    await register("openai/gpt-image-1", 20);
    await register("bytedance-seed/seedream-4.5", 8, {
      sortOrder: 1,
      displayName: "Seedream (fast)",
    });

    const catalog = await loadAiModelCatalog();

    expect(catalog.resolve(OPERATION, "openai/gpt-image-1")?.displayName).toBe(
      "openai/gpt-image-1",
    );
    expect(
      catalog.resolve(OPERATION, "bytedance-seed/seedream-4.5")?.displayName,
    ).toBe("Seedream (fast)");
  });

  it("ignores a row for an operation that no longer exists", async () => {
    await upsertAiOperationModel({
      operation: "image.retired",
      modelId: "openai/gpt-image-1",
      priceUnits: 20,
      displayName: null,
      sortOrder: 0,
      enabled: true,
      updatedBy: "admin-1",
    });

    const catalog = await loadAiModelCatalog();

    expect(catalog.operations()).toEqual([...AI_OPERATIONS]);
  });
});

describe("re-saving a registered model", () => {
  beforeEach(() => {
    const memory = createInMemoryPrisma();
    setDbProvider(async () => memory.prisma as never);
  });

  it("moves an existing row to the provider explicitly selected by an administrator", async () => {
    await upsertAiOperationModel({
      operation: OPERATION,
      modelId: "vendor/shared-model",
      provider: "openrouter",
      priceUnits: 10,
      displayName: null,
      sortOrder: 0,
      enabled: true,
      updatedBy: "admin-1",
    });

    await upsertAiOperationModel({
      operation: OPERATION,
      modelId: "vendor/shared-model",
      provider: "vercel-gateway",
      priceUnits: 10,
      displayName: null,
      sortOrder: 0,
      enabled: true,
      updatedBy: "admin-1",
    });

    const catalog = await loadAiModelCatalog();
    expect(catalog.list(OPERATION)).toEqual([
      expect.objectContaining({
        modelId: "vendor/shared-model",
        provider: "vercel-gateway",
      }),
    ]);
  });

  it("keeps the provider-cost percentage with the selected model", async () => {
    await upsertAiOperationModel({
      operation: OPERATION,
      modelId: "vendor/metered-model",
      usagePercent: 150,
      displayName: null,
      sortOrder: 0,
      enabled: true,
      updatedBy: "admin-1",
    });

    expect((await loadAiModelCatalog()).list(OPERATION)).toEqual([
      expect.objectContaining({
        modelId: "vendor/metered-model",
        usagePercent: 150,
      }),
    ]);
  });

  it("keeps the provider a row already has when the save omits one", async () => {
    // The provider decides which service the request is sent to. A caller that
    // only means to change a price would otherwise re-route the model to
    // OpenRouter, where its id may not exist at all — and nothing on the
    // screen would say the routing had moved.
    await upsertAiOperationModel({
      operation: OPERATION,
      modelId: "vendor/gateway-only",
      provider: "vercel-gateway",
      priceUnits: 10,
      displayName: null,
      sortOrder: 0,
      enabled: true,
      updatedBy: "admin-1",
    });

    await upsertAiOperationModel({
      operation: OPERATION,
      modelId: "vendor/gateway-only",
      priceUnits: 12,
      displayName: null,
      sortOrder: 0,
      enabled: true,
      updatedBy: "admin-1",
    });

    const catalog = await loadAiModelCatalog();
    expect(catalog.list(OPERATION)).toEqual([
      expect.objectContaining({
        modelId: "vendor/gateway-only",
        provider: "vercel-gateway",
        priceUnits: 12,
      }),
    ]);
  });

  it("registers a new row without one on the provider that predates the column", async () => {
    await upsertAiOperationModel({
      operation: OPERATION,
      modelId: "vendor/unstated",
      priceUnits: 10,
      displayName: null,
      sortOrder: 0,
      enabled: true,
      updatedBy: "admin-1",
    });

    const catalog = await loadAiModelCatalog();
    expect(catalog.list(OPERATION)).toEqual([
      expect.objectContaining({
        modelId: "vendor/unstated",
        provider: "openrouter",
      }),
    ]);
  });
});
