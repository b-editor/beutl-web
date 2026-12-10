import { describe, expect, it, beforeEach, afterEach, vi } from "vite-plus/test";
import { Hono } from "hono";
import { sign } from "hono/jwt";
import {
  getCreditAccount,
  setDbProvider,
  upsertAiOperationModel,
  upsertAiSetting,
  upsertSubscription,
} from "@beutl/db";
import { setR2BucketProvider } from "@beutl/api";
import { v3 } from "@beutl/api/app";
import { useFixedAiRateCards } from "../stubs/ai-rate-cards";
import { createInMemoryPrisma } from "../stubs/in-memory-prisma";

// What a caller may choose, and what that choice costs. The two must come out
// of the same resolution: charging one model's price for another model's work
// is the failure this file exists to catch.
vi.mock("../../packages/api/src/ai/openrouter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../packages/api/src/ai/openrouter")>();
  return { ...actual, generateImage: vi.fn() };
});
// Keeps the capability lookup off the network; what each video model accepts is
// covered by the capabilities contract.
vi.mock("../../packages/api/src/ai/openrouter-video", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../packages/api/src/ai/openrouter-video")>();
  return { ...actual, listVideoModels: vi.fn().mockResolvedValue([]) };
});
vi.mock("../../packages/api/src/ai/image-model-capabilities", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../packages/api/src/ai/image-model-capabilities")>();
  return {
    ...actual,
    loadAiImageModelCapabilities: vi.fn(async () => new Map()),
  };
});

import { generateImage } from "../../packages/api/src/ai/openrouter";
import { gatewayProviderCostUsd } from "../../packages/api/src/ai/provider-cost";

const USER_ID = "user-model-selection";
const JWT_SECRET = "test-secret-for-model-selection";
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function makeApp() {
  return new Hono().basePath("/api/v3").route("/", v3);
}

async function authHeaders(idempotencyKey = crypto.randomUUID()) {
  const token = await sign(
    {
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": USER_ID,
      exp: Math.floor(Date.now() / 1000) + 300,
    },
    JWT_SECRET,
    "HS256",
  );
  return {
    Authorization: `Bearer ${token}`,
    "Idempotency-Key": idempotencyKey,
    "content-type": "application/json",
  };
}

async function activatePro() {
  await upsertSubscription({
    userId: USER_ID,
    stripeSubscriptionId: "sub_model_selection",
    status: "active",
    planId: "pro",
    billingOfferId: "offer_pro_test",
    currentPeriodStart: new Date(Date.now() - 24 * 60 * 60 * 1000),
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    cancelAt: null,
  });
}

async function registerImageModels() {
  await upsertAiOperationModel({
    operation: "image.generate",
    modelId: "cheap/model",
    usagePercent: 50,
    priceUnits: 7,
    displayName: null,
    sortOrder: 0,
    enabled: true,
    updatedBy: "admin-1",
  });
  await upsertAiOperationModel({
    operation: "image.generate",
    modelId: "dear/model",
    usagePercent: 150,
    priceUnits: 31,
    displayName: "Dear",
    sortOrder: 1,
    enabled: true,
    updatedBy: "admin-1",
  });
}

async function generateWith(body: Record<string, unknown>, idempotencyKey?: string) {
  return await makeApp().request("/api/v3/ai/images", {
    method: "POST",
    headers: await authHeaders(idempotencyKey),
    body: JSON.stringify({ prompt: "a cat", aspectRatio: "1:1", ...body }),
  });
}

const AI_SOURCE_VIDEO_OPERATIONS = ["video.edit", "video.extend", "video.motion"];

useFixedAiRateCards({ unknownModels: ["cheap/model", "dear/model"] });

describe("choosing a model per request", () => {
  let state: ReturnType<typeof createInMemoryPrisma>["state"];

  beforeEach(async () => {
    vi.clearAllMocks();
    const memory = createInMemoryPrisma();
    state = memory.state;
    setDbProvider(async () => memory.prisma as never);
    setR2BucketProvider(() => ({
      put: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    }));
    process.env.JWT_SECRET = JWT_SECRET;
    process.env.PUBLIC_ORIGIN = "https://beutl.beditor.net";
    vi.mocked(generateImage).mockResolvedValue({
      b64Json: PNG_BASE64,
      mediaType: "image/png",
      providerCostUsd: 0.04,
    });
    await activatePro();
    await registerImageModels();
  });

  afterEach(() => {
    delete process.env.JWT_SECRET;
    delete process.env.PUBLIC_ORIGIN;
  });

  it("applies the chosen model's percentage to actual provider cost", async () => {
    const response = await generateWith({ model: "dear/model" });

    expect(response.status).toBe(200);
    expect(vi.mocked(generateImage)).toHaveBeenCalledWith(
      expect.objectContaining({ model: "dear/model" }),
    );
    const job = [...state.aiJobs.values()][0];
    expect(job).toMatchObject({
      usageUnits: 6,
      usagePercent: 150,
      providerCostUsdMicros: 40_000,
      model: "dear/model",
    });
    expect((await getCreditAccount({ userId: USER_ID })).monthlyUsageUsed).toBe(6);
  });

  it("runs on the first model in display order when none is named", async () => {
    const response = await generateWith({});

    expect(response.status).toBe(200);
    expect(vi.mocked(generateImage)).toHaveBeenCalledWith(
      expect.objectContaining({ model: "cheap/model" }),
    );
    expect([...state.aiJobs.values()][0]).toMatchObject({
      usageUnits: 2,
      usagePercent: 50,
      model: "cheap/model",
    });
  });

  it.each([
    [0.00345678, 0.518517],
    [0.0000005, 0.000075],
  ])(
    "settles the original $%s cost at 150%% without rounding USD first",
    async (providerCostUsd, expectedUnits) => {
      vi.mocked(generateImage).mockResolvedValue({
        b64Json: PNG_BASE64,
        mediaType: "image/png",
        providerCostUsd,
      });
      const response = await generateWith({ model: "dear/model" });
      expect(response.status).toBe(200);
      expect([...state.aiJobs.values()][0].usageUnits).toBe(expectedUnits);
      expect((await getCreditAccount({ userId: USER_ID })).monthlyUsageUsed).toBe(expectedUnits);
    },
  );

  it.each([
    ["0.0034567800000000000001", 0.518518],
    ["3.4567800000000000001E-3", 0.518518],
    ["1e-400", 0.000001],
  ] as const)("settles every digit of the provider's $%s string", async (cost, expectedUnits) => {
    vi.mocked(generateImage).mockResolvedValue({
      b64Json: PNG_BASE64,
      mediaType: "image/png",
      providerCostUsd: gatewayProviderCostUsd({ gateway: { cost } }),
    });
    expect((await generateWith({ model: "dear/model" })).status).toBe(200);
    expect([...state.aiJobs.values()][0].usageUnits).toBe(expectedUnits);
    expect((await getCreditAccount({ userId: USER_ID })).monthlyUsageUsed).toBe(expectedUnits);
  });

  it.each([
    ["2147.483647", 2.147484, 2_147_483_647],
    ["2147.4836470000001", 2.147484, null],
    [3000, 3, null],
    ["3000", 3, null],
  ] as const)(
    "settles a valid $%s charge even when its optional audit field overflows",
    async (cost, units, auditMicros) => {
      await upsertAiSetting({
        key: "billing.providerUsdPerUsageUnit",
        value: "1000",
        updatedBy: "admin",
      });
      await upsertAiOperationModel({
        operation: "image.generate",
        modelId: "dear/model",
        usagePercent: 100,
        priceUnits: 31,
        displayName: "Dear",
        sortOrder: 1,
        enabled: true,
        updatedBy: "admin",
      });
      vi.mocked(generateImage).mockResolvedValue({
        b64Json: PNG_BASE64,
        mediaType: "image/png",
        providerCostUsd: cost,
      });

      const first = await generateWith({ model: "dear/model" }, "audit-range-replay");
      expect(first.status).toBe(200);
      const body = await first.json();
      const job = [...state.aiJobs.values()][0];
      expect(job).toMatchObject({
        status: "succeeded",
        usageUnits: units,
        usageUnitUsdMicros: 1_000_000_000,
        providerCostUsdMicros: auditMicros,
        resultFileId: body.fileId,
      });
      expect(state.files.size).toBe(1);
      expect((await getCreditAccount({ userId: USER_ID })).monthlyUsageUsed).toBe(units);
      expect(state.creditTransactions.filter((row) => row.kind === "refund")).toHaveLength(0);
      const replay = await generateWith({ model: "dear/model" }, "audit-range-replay");
      expect(replay.status).toBe(200);
      expect(await replay.json()).toEqual(body);
      expect(vi.mocked(generateImage)).toHaveBeenCalledOnce();
      expect(
        state.creditTransactions.filter((row) => row.kind === "usage_settlement"),
      ).toHaveLength(1);
    },
  );

  it.each([-1, Number.NaN, "100000000"])(
    "still rejects invalid or unrepresentable actual charges: %s",
    async (cost) => {
      vi.mocked(generateImage).mockResolvedValue({
        b64Json: PNG_BASE64,
        mediaType: "image/png",
        providerCostUsd: cost,
      });
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        expect((await generateWith({ model: "dear/model" })).status).toBe(500);
        expect([...state.aiJobs.values()][0].status).toBe("failed");
        expect((await getCreditAccount({ userId: USER_ID })).monthlyUsageUsed).toBe(0);
        expect(
          state.creditTransactions.filter((row) => row.kind === "usage_settlement"),
        ).toHaveLength(0);
      } finally {
        errors.mockRestore();
      }
    },
  );

  it("refuses an unknown model without reserving or charging", async () => {
    const response = await generateWith({ model: "never/registered" });

    expect(response.status).toBe(400);
    expect(vi.mocked(generateImage)).not.toHaveBeenCalled();
    expect(state.aiJobs.size).toBe(0);
    expect((await getCreditAccount({ userId: USER_ID })).monthlyUsageUsed).toBe(0);
  });

  it("hands back a paid job asked for without naming a model after the default moved", async () => {
    const key = "paid-before-the-default-moved";
    const first = await generateWith({}, key);
    expect(first.status).toBe(200);
    const paid = await first.json();

    // 管理者が既定を入れ替えた。モデルを名指ししていない依頼の指紋に既定を
    // 載せていると、同じ名前で問い合わせ直しても別のリクエストに見えて、
    // 支払い済みの結果に届かなくなる。
    await upsertAiOperationModel({
      operation: "image.generate",
      modelId: "dear/model",
      priceUnits: 31,
      displayName: "Dear",
      sortOrder: -1,
      enabled: true,
      updatedBy: "admin-1",
    });
    vi.mocked(generateImage).mockClear();

    const again = await generateWith({}, key);

    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(paid);
    expect(vi.mocked(generateImage)).not.toHaveBeenCalled();
    expect(state.aiJobs.size).toBe(1);
  });

  it("hands back a paid job under a model that has since been disabled", async () => {
    const key = "paid-before-the-model-went-away";
    const first = await generateWith({ model: "dear/model" }, key);
    expect(first.status).toBe(200);
    const paid = await first.json();

    // 応答が消えたあとに管理者がそのモデルを止めた、という筋。回収を設定判定
    // より後に置くと、支払い済みの結果に二度と手が届かない。
    await upsertAiOperationModel({
      operation: "image.generate",
      modelId: "dear/model",
      priceUnits: 31,
      displayName: "Dear",
      sortOrder: 1,
      enabled: false,
      updatedBy: "admin-1",
    });
    vi.mocked(generateImage).mockClear();

    const again = await generateWith({ model: "dear/model" }, key);

    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(paid);
    // 二度目は作り直していない＝二重課金していない。
    expect(vi.mocked(generateImage)).not.toHaveBeenCalled();
    expect(state.aiJobs.size).toBe(1);
  });

  it("refuses a model the administrator has disabled", async () => {
    await upsertAiOperationModel({
      operation: "image.generate",
      modelId: "dear/model",
      priceUnits: 31,
      displayName: "Dear",
      sortOrder: 1,
      enabled: false,
      updatedBy: "admin-1",
    });

    const response = await generateWith({ model: "dear/model" });

    // Falling back to the default here would run a model the caller did not
    // ask for and charge that model's price.
    expect(response.status).toBe(400);
    expect(state.aiJobs.size).toBe(0);
  });

  it("treats the same prompt on another model as a different request", async () => {
    const key = "same-key-two-models";
    const first = await generateWith({ model: "cheap/model" }, key);
    expect(first.status).toBe(200);

    const second = await generateWith({ model: "dear/model" }, key);

    // The model is part of the request fingerprint, so this is a reused key
    // carrying different content — refused, not replayed as the cheap result.
    expect(second.status).toBe(409);
    expect(state.aiJobs.size).toBe(1);
  });

  it("reads the model from a multipart request too", async () => {
    // The reference-image and frame-image paths are multipart, and their fields
    // are collected by name: a model left out of that list is silently replaced
    // by the default and charged at the default's price.
    const form = new FormData();
    form.set("prompt", "a cat");
    form.set("aspectRatio", "1:1");
    form.set("model", "dear/model");
    form.set(
      "reference",
      new File([Buffer.from(PNG_BASE64, "base64")], "reference.png", {
        type: "image/png",
      }),
    );
    const { "content-type": _contentType, ...headers } = await authHeaders();

    const response = await makeApp().request("/api/v3/ai/images", {
      method: "POST",
      headers,
      body: form,
    });

    expect(response.status).toBe(200);
    expect(vi.mocked(generateImage)).toHaveBeenCalledWith(
      expect.objectContaining({ model: "dear/model" }),
    );
    expect([...state.aiJobs.values()][0]).toMatchObject({
      usageUnits: 6,
      model: "dear/model",
    });
  });

  it("offers both models to the client without saying what either costs", async () => {
    const response = await makeApp().request("/api/v3/ai/capabilities", {
      headers: await authHeaders(),
    });

    const body = await response.json();
    expect(body.operations["image.generate"].models).toEqual([
      expect.objectContaining({
        id: "cheap/model",
        displayName: "cheap/model",
        costTier: null,
        isDefault: true,
      }),
      expect.objectContaining({
        id: "dear/model",
        displayName: "Dear",
        costTier: null,
        isDefault: false,
      }),
    ]);
    // 7 and 31 are what the two are registered at. A model entry carries no
    // number a price could be read out of: video adds the parameters that
    // model accepts, and those are lists of what may be asked for.
    const videoKeys = [
      "aspectRatios",
      "audio",
      "audioRequired",
      "costTier",
      "displayName",
      "durationsSeconds",
      "firstFrame",
      "id",
      "inputReferences",
      "isDefault",
      "lastFrame",
      "maxAudioReferenceBytes",
      "maxAudioReferences",
      "maxInputReferenceBytes",
      "maxInputReferences",
      "maxPromptLength",
      "maxSourceVideoBytes",
      "maxSourceVideoSeconds",
      "maxTotalReferences",
      "maxVideoReferenceBytes",
      "maxVideoReferences",
      "minSourceVideoSeconds",
      "promptToVideo",
      "resolutions",
      "seed",
    ];
    // The three modes that work from an existing clip. They carry what the
    // chosen model will take of that clip, which a plain generation has no
    // use for — and an edit publishes no lengths at all, because its result
    // is as long as its source.
    const sourceVideoKeys = [
      "costTier",
      "displayName",
      "id",
      "isDefault",
      "maxPromptLength",
      "maxSourceVideoBytes",
      "maxSourceVideoSeconds",
      "minSourceVideoSeconds",
    ];
    const imageKeys = [
      "aspectRatios",
      "backgrounds",
      "costTier",
      "displayName",
      "id",
      "isDefault",
      "maxReferenceImages",
      "resolution",
      "seed",
    ];
    for (const [operation, value] of Object.entries(body.operations) as [
      string,
      { models: Record<string, unknown>[] },
    ][]) {
      for (const model of value.models) {
        expect(Object.keys(model).sort()).toEqual(
          operation === "video.generate"
            ? videoKeys
            : operation.startsWith("image.")
              ? imageKeys
              : operation === "video.edit"
                ? sourceVideoKeys
                : AI_SOURCE_VIDEO_OPERATIONS.includes(operation)
                  ? // An extension and a motion job name the length they want;
                    // an edit answers with its source's and names none.
                    [
                      ...sourceVideoKeys,
                      "durationsSeconds",
                      ...(operation === "video.motion" ? ["maxCharacterImageBytes"] : []),
                    ].sort()
                  : ["costTier", "displayName", "id", "isDefault"],
        );
        for (const [key, field] of Object.entries(model)) {
          // An allowance is not a figure a price can be read out of. These say
          // how much a model will take, which a screen needs in order to offer
          // it; what any of it costs is never published here.
          if (key === "maxReferenceImages" || key.startsWith("max") || key.startsWith("min")) {
            continue;
          }
          expect(typeof field).not.toBe("number");
        }
      }
    }
  });
});
