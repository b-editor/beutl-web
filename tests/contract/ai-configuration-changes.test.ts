import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vite-plus/test";
import {
  AI_DEFAULT_OPERATION_MODELS,
  AI_PLAN_MONTHLY_USAGE_LIMIT_KEY,
  AI_SETTINGS,
  aiMinimumChargeOf,
} from "@beutl/core";
import {
  MAX_MODELS_PER_OPERATION,
  matchesAiOperationModelSnapshot,
  validateAiConfigurationChanges,
  type AiOperationModelSnapshot,
} from "../../apps/admin/src/lib/ai-configuration-changes";
import { aiCapabilityKey } from "../../packages/api/src/ai/providers/types";

const defaultModels = AI_DEFAULT_OPERATION_MODELS as Record<
  string,
  { model: string; price: number }
>;

const builtInOf = (operation: string) => [
  {
    modelId: defaultModels[operation]!.model,
    provider: "openrouter",
    priceUnits: defaultModels[operation]!.price,
    enabled: true,
  },
];

function validate(
  input: unknown,
  overrides: {
    storedModelsOf?: (operation: string) => {
      modelId: string;
      provider: string;
      priceUnits: number;
      enabled: boolean;
    }[];
    currentSettingValueOf?: (key: string) => string;
    minimumChargeOf?: (
      operation: string,
      model: { modelId: string; provider: string },
      priceUnits: number,
    ) => number;
  } = {},
) {
  const preparedInput =
    input && typeof input === "object" && !Array.isArray(input)
      ? {
          ...(input as Record<string, unknown>),
          models: Array.isArray((input as Record<string, unknown>).models)
            ? ((input as Record<string, unknown>).models as unknown[]).map((entry) =>
                entry &&
                typeof entry === "object" &&
                !Array.isArray(entry) &&
                !Object.prototype.hasOwnProperty.call(entry, "expected")
                  ? { ...(entry as object), expected: [] }
                  : entry,
              )
            : (input as Record<string, unknown>).models,
        }
      : input;
  return validateAiConfigurationChanges(preparedInput, {
    currentSettingValueOf:
      overrides.currentSettingValueOf ?? ((key) => AI_SETTINGS[key]?.fallback ?? ""),
    storedModelsOf: overrides.storedModelsOf ?? builtInOf,
    builtInModelsOf: builtInOf,
    minimumChargeOf:
      overrides.minimumChargeOf ??
      ((operation, _model, priceUnits) => aiMinimumChargeOf(operation, priceUnits) ?? priceUnits),
  });
}

function model(overrides: Record<string, unknown> = {}) {
  return {
    modelId: "openai/gpt-image-1",
    priceUnits: 20,
    displayName: null,
    enabled: true,
    ...overrides,
  };
}

describe("saving the AI configuration in one go", () => {
  const snapshot = (
    overrides: Partial<AiOperationModelSnapshot> = {},
  ): AiOperationModelSnapshot => ({
    modelId: "openai/gpt-image-1",
    priceUnits: 20,
    displayName: null,
    enabled: true,
    sortOrder: 0,
    updatedAt: "2026-09-06T00:00:00.000Z",
    ...overrides,
  });

  it("rejects a second admin save after the stored row changed", () => {
    const baseline = [snapshot()];
    expect(matchesAiOperationModelSnapshot(baseline, baseline)).toBe(true);
    expect(
      matchesAiOperationModelSnapshot(
        [snapshot({ priceUnits: 25, updatedAt: "2026-09-06T00:01:00.000Z" })],
        baseline,
      ),
    ).toBe(false);
  });

  it("detects a concurrent model capability change", () => {
    const baseline = [snapshot({ imageSizeMode: "aspect_ratio" })];
    expect(
      matchesAiOperationModelSnapshot([snapshot({ imageSizeMode: "explicit_1k" })], baseline),
    ).toBe(false);
  });

  it("validates per-model image and video behavior", () => {
    const image = validate({
      settings: [],
      models: [
        {
          operation: "image.generate",
          models: [
            model({
              provider: "vercel-gateway",
              imageSizeMode: "explicit_1k",
              imageOutputTokenProfile: "grid_48_medium",
            }),
          ],
        },
      ],
    });
    expect(image).toMatchObject({
      ok: true,
      models: [
        {
          models: [
            {
              imageSizeMode: "explicit_1k",
              imageOutputTokenProfile: "grid_48_medium",
            },
          ],
        },
      ],
    });
    expect(
      validate({
        settings: [],
        models: [
          {
            operation: "image.generate",
            models: [model({ imageSizeMode: "explicit_1k" })],
          },
        ],
      }),
    ).toMatchObject({ ok: false, message: "Invalid image size mode" });
    expect(
      validate({
        settings: [],
        models: [
          {
            operation: "video.generate",
            models: [model({ modelId: "example/video", videoAudioRequired: true })],
          },
        ],
      }),
    ).toMatchObject({ ok: true });
    expect(
      validate({
        settings: [],
        models: [
          {
            operation: "image.generate",
            models: [model({ videoAudioRequired: true })],
          },
        ],
      }),
    ).toMatchObject({ ok: false, message: "Invalid video audio requirement" });
  });

  it("detects a concurrent add instead of deleting it as stale", () => {
    const baseline = [snapshot()];
    const concurrent = [...baseline, snapshot({ modelId: "google/veo-3.1", sortOrder: 1 })];
    expect(matchesAiOperationModelSnapshot(concurrent, baseline)).toBe(false);
  });

  it("accepts an empty expected snapshot for an operation using its built-in fallback", () => {
    expect(matchesAiOperationModelSnapshot([], [])).toBe(true);
    expect(matchesAiOperationModelSnapshot([snapshot()], [])).toBe(false);
  });

  it("wires opaque model snapshots from the page into the transactional save", async () => {
    const [pageSource, formSource, actionSource] = await Promise.all([
      readFile(
        new URL("../../apps/admin/src/app/[lang]/admin/ai/page.tsx", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../../apps/admin/src/app/[lang]/admin/ai/settings-form.tsx", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../../apps/admin/src/app/[lang]/admin/ai/actions.ts", import.meta.url),
        "utf8",
      ),
    ]);
    expect(pageSource).toContain("modelSnapshots={modelSnapshots}");
    expect(formSource).toContain("reduceModelDrafts(previous");
    expect(formSource).toContain("serializeModelDrafts(modelDrafts)");
    expect(actionSource).toContain("matchesAiOperationModelSnapshot(actual, draft.expected)");
    expect(actionSource).toContain(
      'return { ok: false as const, message: t("admin:ai.form.saveConflict") }',
    );
    expect(actionSource).toContain("minimumChargeOf: () => 1");
    expect(actionSource).toContain("before.usagePercent === model.usagePercent");
  });

  it("accepts an allowance and a model list together", () => {
    const result = validate({
      settings: [{ key: AI_PLAN_MONTHLY_USAGE_LIMIT_KEY, value: "800" }],
      models: [
        {
          operation: "image.generate",
          models: [
            model({ displayName: "  Fast  " }),
            model({
              modelId: "bytedance-seed/seedream-4.5",
              priceUnits: 8,
            }),
          ],
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.allowance).toBe(800);
    expect(result.models[0]!.models.map((entry) => entry.modelId)).toEqual([
      "openai/gpt-image-1",
      "bytedance-seed/seedream-4.5",
    ]);
    expect(result.models[0]!.models[0]!.displayName).toBe("Fast");
  });

  it("measures the allowance against the prices landing with it", () => {
    // Raising a price and the allowance that covers it in one save has to be
    // judged on the state it produces; either half alone reads as a mistake.
    const result = validate({
      settings: [{ key: AI_PLAN_MONTHLY_USAGE_LIMIT_KEY, value: "900" }],
      models: [
        {
          operation: "video.generate",
          models: [model({ modelId: "google/veo-3.1", priceUnits: 200 })],
        },
      ],
    });

    expect(result.ok).toBe(true);
  });

  it("refuses an allowance no model of an operation could be started on", () => {
    const result = validate({
      settings: [{ key: AI_PLAN_MONTHLY_USAGE_LIMIT_KEY, value: "100" }],
      models: [
        {
          operation: "video.generate",
          models: [model({ modelId: "google/veo-3.1", priceUnits: 200 })],
        },
      ],
    });

    expect(result).toMatchObject({ ok: false });
    expect(result.ok === false && result.message).toContain("video.generate");
  });

  it("judges an operation it does not touch on what is stored", () => {
    const result = validate(
      { settings: [{ key: AI_PLAN_MONTHLY_USAGE_LIMIT_KEY, value: "100" }], models: [] },
      {
        storedModelsOf: (operation) =>
          operation === "video.generate"
            ? [
                {
                  modelId: "expensive/video",
                  provider: "openrouter",
                  priceUnits: 200,
                  enabled: true,
                },
              ]
            : builtInOf(operation),
      },
    );

    expect(result).toMatchObject({ ok: false });
  });

  it("uses each video model's minimum supported duration", () => {
    const result = validate(
      {
        settings: [{ key: AI_PLAN_MONTHLY_USAGE_LIMIT_KEY, value: "100" }],
        models: [
          {
            operation: "video.generate",
            models: [model({ modelId: "google/veo-3.1", priceUnits: 40 })],
          },
        ],
      },
      {
        minimumChargeOf: (operation, model, priceUnits) =>
          operation === "video.generate" && model.modelId === "google/veo-3.1"
            ? priceUnits * 4
            : priceUnits,
      },
    );

    expect(result).toMatchObject({ ok: false });
    expect(result.ok === false && result.message).toContain("video.generate");
  });

  it.each([
    ["video.edit", 5],
    ["video.edit", 4.1],
    ["video.extend", 5],
    ["video.motion", 5],
  ] as const)(
    "requires an affordable %s request with source minimum %s",
    (operation, minSourceVideoSeconds) => {
      const capabilities = new Map([
        [
          aiCapabilityKey("openrouter", "video/source"),
          { durations: [1], minSourceVideoSeconds: 1 },
        ],
        [
          aiCapabilityKey("vercel-gateway", "video/source"),
          { durations: [8, 5], minSourceVideoSeconds },
        ],
      ]);
      const input = (priceUnits: number) => ({
        settings: [{ key: AI_PLAN_MONTHLY_USAGE_LIMIT_KEY, value: "500" }],
        models: [
          {
            operation,
            models: [model({ modelId: "video/source", provider: "vercel-gateway", priceUnits })],
          },
        ],
      });
      const minimumChargeOf = (
        operation: string,
        model: { modelId: string; provider: string },
        priceUnits: number,
      ) =>
        aiMinimumChargeOf(
          operation,
          priceUnits,
          capabilities.get(aiCapabilityKey(model.provider, model.modelId)),
        ) ?? priceUnits;

      expect(validate(input(100), { minimumChargeOf })).toMatchObject({ ok: true });
      const over = validate(input(101), { minimumChargeOf });
      expect(over).toMatchObject({ ok: false });
      expect(over.ok === false && over.message).toContain(operation);
    },
  );

  it("falls back to the built-in model when every row is removed", () => {
    // The stored rows are the ones going away, so they cannot answer what the
    // operation would then run on.
    const result = validate(
      {
        settings: [{ key: AI_PLAN_MONTHLY_USAGE_LIMIT_KEY, value: "200" }],
        models: [{ operation: "video.generate", models: [] }],
      },
      {
        storedModelsOf: (operation) =>
          operation === "video.generate"
            ? [
                {
                  modelId: "stored/video",
                  provider: "openrouter",
                  priceUnits: 1,
                  enabled: true,
                },
              ]
            : builtInOf(operation),
        minimumChargeOf: (operation, model, priceUnits) =>
          operation === "video.generate" && model.modelId === "google/veo-3.1"
            ? priceUnits * 4
            : priceUnits,
      },
    );

    // The built-in video model is 40 units a second and starts at four seconds,
    // so its minimum 160-unit request remains affordable within the allowance.
    expect(result).toMatchObject({ ok: true });
  });

  it("ignores models nobody can pick when judging the allowance", () => {
    const result = validate({
      settings: [{ key: AI_PLAN_MONTHLY_USAGE_LIMIT_KEY, value: "100" }],
      models: [
        {
          operation: "image.generate",
          models: [
            model({ modelId: "cheap/model", priceUnits: 5, enabled: false }),
            model({ modelId: "dear/model", priceUnits: 400 }),
          ],
        },
      ],
    });

    expect(result).toMatchObject({ ok: false });
  });

  it("refuses the same model twice in one operation", () => {
    const result = validate({
      settings: [],
      models: [
        {
          operation: "image.generate",
          models: [model(), model({ priceUnits: 30 })],
        },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      message: "Duplicate model for image.generate: openai/gpt-image-1",
    });
  });

  it("refuses the same operation twice", () => {
    const result = validate({
      settings: [],
      models: [
        { operation: "image.generate", models: [model()] },
        { operation: "image.generate", models: [] },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      message: "Duplicate operation: image.generate",
    });
  });

  it("refuses an operation that does not exist", () => {
    expect(
      validate({
        settings: [],
        models: [{ operation: "image.retired", models: [model()] }],
      }),
    ).toMatchObject({ ok: false, message: "Invalid operation" });
  });

  it("caps how many models one operation can carry", () => {
    const result = validate({
      settings: [],
      models: [
        {
          operation: "image.generate",
          models: Array.from({ length: MAX_MODELS_PER_OPERATION + 1 }, (_, i) =>
            model({ modelId: `provider/model-${i}` }),
          ),
        },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      message: "Too many models for image.generate",
    });
  });

  it("refuses a save that carries nothing", () => {
    expect(validate({ settings: [], models: [] })).toMatchObject({
      ok: false,
      message: "No changes were submitted",
    });
  });

  it("refuses values whose types were lost in transit", () => {
    expect(validate(null)).toMatchObject({ ok: false });
    expect(validate({ settings: [], models: "nope" })).toMatchObject({
      ok: false,
      message: "Invalid model changes",
    });
    expect(
      validate({
        settings: [],
        models: [{ operation: "image.generate", models: [model({ enabled: "true" })] }],
      }),
    ).toMatchObject({ ok: false });
  });
});
