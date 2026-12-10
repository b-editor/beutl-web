import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Hono } from "hono";
import { sign } from "hono/jwt";
import translations from "../../packages/api/src/v3/ai/translations";
import transcriptions from "../../packages/api/src/v3/ai/transcriptions";
import images from "../../packages/api/src/v3/ai/images";
import * as usageCost from "../../packages/api/src/ai/usage-cost";
import { createInMemoryPrisma } from "../stubs/in-memory-prisma";
import { setDbProvider } from "@beutl/db";
import { aiCapabilityKey, setR2BucketProvider } from "@beutl/api";

// The dashboard AI server actions call @beutl/api shared logic directly.
// Mock the provider layer so the actions can be exercised without a real
// database or R2 bucket.
vi.mock("@/lib/auth-guard", () => ({
  throwIfUnauth: vi.fn(async () => ({
    session: { id: "session-1" },
    user: { id: "user-1", email: "user@example.com" },
  })),
}));
vi.mock("@beutl/next/language", () => ({
  getLanguage: vi.fn(async () => "en"),
}));
vi.mock("@beutl/i18n", () => ({
  getTranslation: vi.fn(async () => ({
    t: (key: string) => key,
  })),
}));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ "x-url": "https://beutl.example/dashboard/ai" })),
}));
vi.mock("@/lib/content-url", () => ({
  getContentUrl: vi.fn(async (id?: string | null) =>
    id ? `https://beutl.example/api/contents/${id}` : null,
  ),
}));

import {
  deleteJobAction,
  generateImageAction,
  editImageAction,
  listJobsAction,
  refreshVideoJobAction,
  retryJobAction,
  translateAction,
  transcribeAction,
} from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/ai/actions";
import { aiFailureResult } from "../../apps/web/src/lib/ai-screen";
import {
  AI_JOB_FAILURE_MESSAGES,
  AiProviderError,
  createReservedAiJob,
  readAiJsonResult,
  saveAiImage,
  toAiRequestIdentity,
} from "@beutl/api";
import {
  consumeUsage,
  createAiJob,
  createFile,
  getCreditAccount,
  getAiJobById,
  getAiJobResultFile,
  upsertAiOperationModel,
  upsertSubscription,
} from "@beutl/db";
import { videoProviderFor } from "@beutl/api";
import { retryJobFingerprint } from "../../apps/web/src/lib/ai-retry-attempt";

const loadAiImageModelCapabilities = vi.hoisted(() => vi.fn(async () => new Map()));
const loadAiVideoModelCapabilities = vi.hoisted(() => vi.fn(async () => new Map()));
const createAndAttachVideoJob = vi.hoisted(() => vi.fn(async () => undefined));
const synchronizeAiVideoJob = vi.hoisted(() => vi.fn());

// The actions resolve a provider from the catalog rather than importing one,
// so the registry accessors are pointed at the same mocks the assertions below
// read. Keeping the identity means every `expect(generateImage)` still sees the
// call the action made.
const generateImage = vi.hoisted(() => vi.fn());
const editImage = vi.hoisted(() => vi.fn());
const translateSegments = vi.hoisted(() => vi.fn());
const transcribeAudio = vi.hoisted(() => vi.fn());

vi.mock("../../packages/api/src/ai/credits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../packages/api/src/ai/credits")>()),
  createReservedAiJob: vi.fn(),
}));
vi.mock("../../packages/api/src/ai/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../packages/api/src/ai/storage")>()),
  saveAiImage: vi.fn(),
  readAiJsonResult: vi.fn(),
}));
vi.mock("../../packages/api/src/ai/providers/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../packages/api/src/ai/providers/registry")>()),
  imageProviderFor: () => ({ generate: generateImage, edit: editImage }),
  translationProviderFor: () => ({ translate: translateSegments }),
  transcriptionProviderFor: () => ({ transcribe: transcribeAudio }),
}));
vi.mock("../../packages/api/src/ai/image-model-capabilities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../packages/api/src/ai/image-model-capabilities")>()),
  loadAiImageModelCapabilities,
}));

vi.mock("@beutl/api/ai/video-model-capabilities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@beutl/api/ai/video-model-capabilities")>()),
  loadAiVideoModelCapabilities,
}));
vi.mock("@beutl/api/ai/video-jobs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@beutl/api/ai/video-jobs")>()),
  createAndAttachVideoJob,
  synchronizeAiVideoJob,
}));

vi.mock("@beutl/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@beutl/db")>();
  return { ...actual, getAiJobResultFile: vi.fn() };
});

describe("dashboard AI actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const memory = createInMemoryPrisma();
    setDbProvider(async () => memory.prisma as never);
    setR2BucketProvider(() => ({
      put: vi.fn(async () => ({})),
      delete: vi.fn(async () => undefined),
    }));
    loadAiImageModelCapabilities.mockReset();
    loadAiImageModelCapabilities.mockResolvedValue(new Map());
    loadAiVideoModelCapabilities.mockReset();
    loadAiVideoModelCapabilities.mockResolvedValue(new Map());
    createAndAttachVideoJob.mockReset();
    createAndAttachVideoJob.mockResolvedValue(undefined);
    synchronizeAiVideoJob.mockReset();
  });

  it("explains a provider 402 when refreshing a video job", async () => {
    const job = await createAiJob({
      userId: "user-1",
      kind: "video",
      provider: "vercel-gateway",
      providerJobId: "job-gateway-1",
      status: "running",
      usageUnits: 32,
      model: "minimax/minimax-h3",
    });
    synchronizeAiVideoJob.mockRejectedValue(
      new AiProviderError("sensitive upstream billing detail", { httpStatus: 402 }),
    );
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await refreshVideoJobAction(job.id);

    expect(result).toMatchObject({
      success: false,
      message: "api-errors:aiProviderBillingUnavailable",
    });
    expect(warning).toHaveBeenCalledWith("Failed to synchronize AI video job", {
      jobId: job.id,
      httpStatus: 402,
      errorType: "AiProviderError",
    });
    expect(JSON.stringify(warning.mock.calls)).not.toContain("sensitive upstream billing detail");
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("sensitive upstream billing detail");
  });

  // Every submission carries the key that makes a resubmission land on the job
  // the first arrival created instead of reserving and charging again.
  function generateForm(prompt = "a cat"): FormData {
    const formData = new FormData();
    formData.set("prompt", prompt);
    formData.set("size", "1024x1024");
    formData.set("idempotencyKey", "3f1a0d0e-0000-4000-8000-000000000001");
    return formData;
  }

  it("rejects an empty prompt", async () => {
    const formData = generateForm("  ");
    const result = await generateImageAction({ success: false }, formData);
    expect(result.success).toBe(false);
    expect(result.message).toContain("invalidRequestBody");
  });

  it("refuses a submission that carries no idempotency key", async () => {
    const formData = generateForm();
    formData.delete("idempotencyKey");

    const result = await generateImageAction({ success: false }, formData);

    expect(result.success).toBe(false);
    expect(result.message).toContain("invalidRequestBody");
    // Nothing may be reserved for a request that cannot be recognized on its
    // way back in.
    expect(createReservedAiJob).not.toHaveBeenCalled();
  });

  it("reports plan-required when the reservation is rejected", async () => {
    vi.mocked(createReservedAiJob).mockResolvedValue({
      ok: false,
      errorCode: "aiPlanRequired",
      status: 402,
    });
    const result = await generateImageAction({ success: false }, generateForm());
    expect(result.success).toBe(false);
    expect(result.message).toContain("aiPlanRequired");
  });

  it.each([
    "aiRequestChanged",
    "aiRequestInProgress",
    "aiResultUnavailable",
    "aiRequestInterrupted",
  ])("retains the idempotency key for recoverable reservation error %s", (errorCode) => {
    const result = aiFailureResult(errorCode, (key) => key);
    expect(result).toEqual({
      success: false,
      message: `api-errors:${errorCode}`,
      keepIdempotencyKey: true,
    });
  });

  it.each([
    "doNotHavePermissions",
    "aiPlanRequired",
    "aiJobLimitReached",
    "aiRequestWasDeleted",
    "aiUsageLimitExceeded",
    "aiProviderError",
  ])("clears the idempotency key for terminal reservation error %s", (errorCode) => {
    const result = aiFailureResult(errorCode, (key) => key);
    expect(result).toEqual({
      success: false,
      message: `api-errors:${errorCode}`,
    });
  });

  it("returns the generated image URL on success", async () => {
    vi.mocked(createReservedAiJob).mockResolvedValue({
      ok: true,
      outcome: "reserved",
      job: {
        id: "job-1",
        status: "running",
        resultFileId: null,
        resultFile: null,
      },
    });
    vi.mocked(generateImage).mockResolvedValue({
      b64Json:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      mediaType: "image/png",
    });
    vi.mocked(saveAiImage).mockResolvedValue({
      id: "file-1",
      name: "ai-image-job-1.png",
      mimeType: "image/png",
    });
    const result = await generateImageAction({ success: false }, generateForm());
    if (!result.success) {
      throw new Error(`generateImageAction failed: ${result.message}`);
    }
    expect(result.jobId).toBe("job-1");
    expect(result.url).toContain("/api/contents/file-1");
    expect(createReservedAiJob).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKeyHash: expect.any(String),
        requestFingerprint: expect.any(String),
      }),
    );
  });

  it("derives the same identity for a resubmission and a different one for a new prompt", async () => {
    vi.mocked(createReservedAiJob).mockResolvedValue({
      ok: true,
      outcome: "reserved",
      job: { id: "job-1", status: "running", resultFileId: null, resultFile: null },
    });
    vi.mocked(generateImage).mockResolvedValue({
      b64Json:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      mediaType: "image/png",
    });
    vi.mocked(saveAiImage).mockResolvedValue({
      id: "file-1",
      name: "ai-image-job-1.png",
      mimeType: "image/png",
    });

    await generateImageAction({ success: false }, generateForm());
    await generateImageAction({ success: false }, generateForm());
    await generateImageAction({ success: false }, generateForm("a dog"));

    const [first, second, third] = vi.mocked(createReservedAiJob).mock.calls.map(([args]) => args);
    expect(second.idempotencyKeyHash).toBe(first.idempotencyKeyHash);
    expect(second.requestFingerprint).toBe(first.requestFingerprint);
    // Same key, different content: the reservation layer answers this with a
    // conflict rather than charging for the second prompt.
    expect(third.requestFingerprint).not.toBe(first.requestFingerprint);
  });

  it("retains a key after a parallel body conflict and replays without a second provider call", async () => {
    vi.mocked(createReservedAiJob)
      .mockResolvedValueOnce({
        ok: true,
        outcome: "reserved",
        job: { id: "job-1", status: "running", resultFileId: null, resultFile: null },
      })
      .mockResolvedValueOnce({
        ok: false,
        errorCode: "aiRequestChanged",
        status: 409,
      })
      .mockResolvedValueOnce({
        ok: true,
        outcome: "existing",
        job: {
          id: "job-1",
          status: "succeeded",
          resultFileId: "file-1",
          resultFile: { name: "result.png", mimeType: "image/png" },
        },
      });
    vi.mocked(generateImage).mockResolvedValue({
      b64Json:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      mediaType: "image/png",
    });
    vi.mocked(saveAiImage).mockResolvedValue({
      id: "file-1",
      name: "ai-image-job-1.png",
      mimeType: "image/png",
    });

    const first = await generateImageAction({ success: false }, generateForm());
    const conflict = await generateImageAction({ success: false }, generateForm("a dog"));
    const replay = await generateImageAction({ success: false }, generateForm());

    expect(first.success).toBe(true);
    expect(conflict).toMatchObject({
      success: false,
      message: "api-errors:aiRequestChanged",
      keepIdempotencyKey: true,
    });
    expect(replay).toMatchObject({ success: true, jobId: "job-1" });
    expect(generateImage).toHaveBeenCalledTimes(1);
    const calls = vi.mocked(createReservedAiJob).mock.calls;
    expect(calls[1]![0].idempotencyKeyHash).toBe(calls[0]![0].idempotencyKeyHash);
    expect(calls[2]![0].idempotencyKeyHash).toBe(calls[0]![0].idempotencyKeyHash);
    expect(calls[1]![0].requestFingerprint).not.toBe(calls[0]![0].requestFingerprint);
  });

  describe("a resubmission of a finished request", () => {
    function translateForm(): FormData {
      const formData = new FormData();
      formData.set("targetLanguage", "en");
      formData.set(
        "segments",
        JSON.stringify([
          { id: "1", text: "こんにちは" },
          { id: "2", text: "さようなら" },
        ]),
      );
      formData.set("idempotencyKey", "3f1a0d0e-0000-4000-8000-000000000002");
      return formData;
    }

    it("answers with the result the first submission paid for", async () => {
      vi.mocked(createReservedAiJob).mockResolvedValue({
        ok: true,
        outcome: "existing",
        job: { id: "job-9", status: "succeeded", resultFileId: "file-9" },
      });
      vi.mocked(getAiJobResultFile).mockResolvedValue({
        id: "file-9",
        objectKey: "ai/text/job-9/result",
      } as never);
      vi.mocked(readAiJsonResult).mockResolvedValue({
        version: 1,
        kind: "translation",
        targetLanguage: "en",
        segments: [
          { id: "1", text: "Hello" },
          { id: "2", text: "Goodbye" },
        ],
      });

      const result = await translateAction({ success: false }, translateForm());

      // Returning only a URL left the screen blank: the editor renders segments.
      expect(result.success).toBe(true);
      expect(result.segments).toEqual([
        { id: "1", text: "Hello" },
        { id: "2", text: "Goodbye" },
      ]);
      // The provider must not be called again for work already charged for.
      expect(translateSegments).not.toHaveBeenCalled();
    });

    it("retains a provider billing refusal on an image replay", async () => {
      vi.mocked(createReservedAiJob).mockResolvedValue({
        ok: true,
        outcome: "existing",
        job: {
          id: "job-billing",
          status: "failed",
          resultFileId: null,
          error: AI_JOB_FAILURE_MESSAGES.providerBilling,
        },
      });

      const result = await generateImageAction({ success: false }, generateForm());

      expect(result).toMatchObject({
        success: false,
        message: "api-errors:aiProviderBillingUnavailable",
      });
      expect(generateImage).not.toHaveBeenCalled();
    });

    it("reports a failure rather than an empty screen when the stored result does not match", async () => {
      vi.mocked(createReservedAiJob).mockResolvedValue({
        ok: true,
        outcome: "existing",
        job: { id: "job-9", status: "succeeded", resultFileId: "file-9" },
      });
      vi.mocked(getAiJobResultFile).mockResolvedValue({
        id: "file-9",
        objectKey: "ai/text/job-9/result",
      } as never);
      vi.mocked(readAiJsonResult).mockResolvedValue({
        version: 1,
        kind: "translation",
        segments: [{ id: "1", text: "Hello" }],
      });

      const result = await translateAction({ success: false }, translateForm());

      expect(result.success).toBe(false);
      // 支払い済みの結果を読み出せなかっただけ。返金済みの失敗として返すと、
      // フォームは名前を捨て、次の送信が新規課金になる。
      expect(result.message).toContain("aiResultUnavailable");
      expect(result.keepIdempotencyKey).toBe(true);
    });
  });

  // The provider answers one translation per ID, so a repeat can never be
  // matched back and the request could not have succeeded. Caught after the
  // call, the user is refunded but the operator has already paid for it.
  it("refuses a repeated segment id before reserving or calling the provider", async () => {
    const formData = new FormData();
    formData.set("targetLanguage", "en");
    formData.set(
      "segments",
      JSON.stringify([
        { id: "1", text: "こんにちは" },
        { id: "1", text: "さようなら" },
      ]),
    );
    formData.set("idempotencyKey", "3f1a0d0e-0000-4000-8000-000000000003");

    const result = await translateAction({ success: false }, formData);

    expect(result.success).toBe(false);
    expect(result.message).toContain("invalidRequestBody");
    expect(createReservedAiJob).not.toHaveBeenCalled();
    expect(translateSegments).not.toHaveBeenCalled();
  });

  it("settles actual Gateway cost before dashboard deletion", async () => {
    const memory = createInMemoryPrisma();
    setDbProvider(async () => memory.prisma as never);
    const now = Date.now();
    const usagePeriod = {
      start: new Date(now - 24 * 60 * 60 * 1000),
      end: new Date(now + 24 * 60 * 60 * 1000),
    };
    await upsertSubscription({
      userId: "user-1",
      stripeSubscriptionId: "sub_dashboard_video_delete",
      status: "active",
      planId: "pro",
      billingOfferId: "offer_pro_test",
      currentPeriodStart: usagePeriod.start,
      currentPeriodEnd: usagePeriod.end,
    });
    const job = await createAiJob({
      userId: "user-1",
      kind: "video",
      provider: "vercel-gateway",
      providerJobId: "gateway-dashboard-delete",
      status: "succeeded",
      usageUnits: 60,
      reservedUsageUnits: 60,
      estimatedUsageUnits: 50,
      usageUnitUsdMicros: 10_000,
      usagePercent: 100,
      model: "minimax/minimax-h3",
    });
    await consumeUsage({
      userId: "user-1",
      amount: 60,
      monthlyUsageLimit: 200,
      usagePeriod,
      aiJobId: job.id,
    });
    const file = await createFile({
      userId: "user-1",
      name: "dashboard-video.mp4",
      objectKey: "ai/video/dashboard-delete",
      size: 4,
      mimeType: "video/mp4",
      visibility: "PRIVATE",
    });
    memory.state.aiJobs.get(job.id)!.resultFileId = file.id;
    const status = vi.spyOn(videoProviderFor("vercel-gateway"), "status").mockResolvedValue({
      id: "gateway-dashboard-delete",
      status: "completed",
      error: null,
      providerCostUsd: "0.30",
    });
    try {
      const result = await deleteJobAction(job.id);
      expect(result).toMatchObject({ success: true });
      expect(memory.state.aiJobs.get(job.id)).toMatchObject({
        providerJobId: null,
        usageUnits: 30,
        usageSettledAt: expect.any(Date),
        deletedAt: expect.any(Date),
      });
      expect((await getCreditAccount({ userId: "user-1" })).monthlyUsageUsed).toBe(30);
      expect(status).toHaveBeenCalledOnce();
    } finally {
      status.mockRestore();
    }
  });

  it("lists jobs for the signed-in user", async () => {
    const memory = createInMemoryPrisma();
    setDbProvider(async () => memory.prisma as never);
    memory.state.aiJobs.set("job-1", {
      id: "job-1",
      userId: "user-1",
      kind: "image",
      provider: "openrouter",
      providerJobId: null,
      idempotencyKeyHash: null,
      requestFingerprint: null,
      callbackNonceHash: null,
      status: "succeeded",
      inputParams: { prompt: "a cat", size: "1024x1024" },
      usageUnits: 20,
      error: null,
      resultFileId: "file-1",
      providerPollLeaseExpiresAt: null,
      finalizationToken: null,
      finalizationLeaseExpiresAt: null,
      createdAt: new Date("2026-08-16T00:00:00.000Z"),
      updatedAt: new Date("2026-08-16T00:00:00.000Z"),
      deletedAt: null,
    });
    const result = await listJobsAction();
    expect(result.success).toBe(true);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs?.[0]).toMatchObject({
      id: "job-1",
      kind: "image",
      status: "succeeded",
      canRetry: true,
    });
  });

  it("hides retry for invalid or unknown persisted fields", async () => {
    const memory = createInMemoryPrisma();
    setDbProvider(async () => memory.prisma as never);
    const base = {
      userId: "user-1",
      provider: "openrouter",
      providerJobId: null,
      idempotencyKeyHash: null,
      requestFingerprint: null,
      callbackNonceHash: null,
      status: "failed",
      usageUnits: 20,
      error: null,
      resultFileId: null,
      providerPollLeaseExpiresAt: null,
      finalizationToken: null,
      finalizationLeaseExpiresAt: null,
      deletedAt: null,
      createdAt: new Date("2026-08-16T00:00:00.000Z"),
      updatedAt: new Date("2026-08-16T00:00:00.000Z"),
    } as const;
    memory.state.aiJobs.set("invalid", {
      ...base,
      id: "invalid",
      kind: "image",
      inputParams: { prompt: "a cat", aspectRatio: "future", size: "1024x1024" },
    });
    memory.state.aiJobs.set("unknown", {
      ...base,
      id: "unknown",
      kind: "video",
      inputParams: { prompt: "a cat", durationSeconds: 4, unexpected: true },
    });
    memory.state.aiJobs.set("secret", {
      ...base,
      id: "secret",
      kind: "image",
      inputParams: { prompt: "a cat", size: "1024x1024", providerSecret: "must-not-leak" },
    });
    const result = await listJobsAction();
    expect(result.jobs?.find((job) => job.id === "invalid")).toMatchObject({ canRetry: false });
    expect(result.jobs?.find((job) => job.id === "unknown")).toMatchObject({ canRetry: false });
    expect(result.jobs?.find((job) => job.id === "invalid")?.inputParams).toBeNull();
    expect(result.jobs?.find((job) => job.id === "unknown")?.inputParams).toBeNull();
    expect(result.jobs?.find((job) => job.id === "secret")?.inputParams).toEqual({
      prompt: "a cat",
      size: "1024x1024",
    });
  });

  describe("rerunning a job", () => {
    async function registerImageModels(dearIsEnabled: boolean) {
      await upsertAiOperationModel({
        operation: "image.generate",
        modelId: "cheap/model",
        priceUnits: 6,
        displayName: null,
        sortOrder: 0,
        enabled: true,
        updatedBy: "admin-1",
      });
      await upsertAiOperationModel({
        operation: "image.generate",
        modelId: "dear/model",
        priceUnits: 44,
        displayName: null,
        sortOrder: 1,
        enabled: dearIsEnabled,
        updatedBy: "admin-1",
      });
    }

    async function registerVideoModel() {
      await upsertAiOperationModel({
        operation: "video.generate",
        modelId: "dear/video",
        priceUnits: 8,
        displayName: null,
        sortOrder: 0,
        enabled: true,
        updatedBy: "admin-1",
      });
    }

    async function seedFailedImageJob() {
      return await createAiJob({
        userId: "user-1",
        kind: "image",
        provider: "openrouter",
        status: "failed",
        inputParams: { prompt: "a cat", aspectRatio: "1:1" },
        usageUnits: 44,
        model: "dear/model",
      });
    }

    it("retries a legacy video row with the canonical history fingerprint", async () => {
      await registerVideoModel();
      const job = await createAiJob({
        userId: "user-1",
        kind: "video",
        provider: "openrouter",
        status: "failed",
        inputParams: { prompt: "legacy video" },
        usageUnits: 32,
        model: "dear/video",
      });

      const listed = await listJobsAction();
      const historyJob = listed.jobs?.find((candidate) => candidate.id === job.id);
      expect(historyJob).toMatchObject({
        inputParams: {
          prompt: "legacy video",
          durationSeconds: 4,
          resolution: "720p",
          aspectRatio: "16:9",
          generateAudio: true,
        },
        canRetry: true,
      });
      const expectedFingerprint = await retryJobFingerprint({
        kind: "video",
        model: "dear/video",
        inputParams: historyJob?.inputParams,
      });
      vi.mocked(createReservedAiJob).mockResolvedValue({
        ok: true,
        outcome: "reserved",
        job: {
          id: "job-legacy-video-retry",
          status: "queued",
          resultFileId: null,
          resultFile: null,
        },
      });

      const previousOrigin = process.env.PUBLIC_ORIGIN;
      process.env.PUBLIC_ORIGIN = "https://beutl.example";
      let result: Awaited<ReturnType<typeof retryJobAction>>;
      try {
        result = await retryJobAction(
          job.id,
          "3f1a0d0e-0000-4000-8000-000000000017",
          expectedFingerprint,
        );
      } finally {
        if (previousOrigin === undefined) {
          delete process.env.PUBLIC_ORIGIN;
        } else {
          process.env.PUBLIC_ORIGIN = previousOrigin;
        }
      }

      expect(result).toMatchObject({
        success: true,
        jobId: "job-legacy-video-retry",
      });
      expect(createReservedAiJob).toHaveBeenCalledWith(
        expect.objectContaining({
          inputParams: {
            prompt: "legacy video",
            durationSeconds: 4,
            resolution: "720p",
            aspectRatio: "16:9",
            generateAudio: true,
          },
        }),
      );
      expect(vi.mocked(createReservedAiJob).mock.calls.at(-1)?.[0]).not.toHaveProperty(
        "activeJobLimit",
      );
      expect(createAndAttachVideoJob).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: "legacy video",
          durationSeconds: 4,
          resolution: "720p",
          aspectRatio: "16:9",
          generateAudio: true,
        }),
      );
    });

    it("repeats the model the original ran on", async () => {
      await registerImageModels(true);
      const job = await seedFailedImageJob();
      vi.mocked(createReservedAiJob).mockResolvedValue({
        ok: true,
        outcome: "reserved",
        job: { id: "job-retry", status: "running", resultFileId: null, resultFile: null },
      });
      vi.mocked(generateImage).mockResolvedValue({
        b64Json:
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        mediaType: "image/png",
      });
      vi.mocked(saveAiImage).mockResolvedValue({
        id: "file-retry",
        name: "ai-image-job-retry.png",
        mimeType: "image/png",
      });

      const result = await retryJobAction(job.id, "3f1a0d0e-0000-4000-8000-000000000010");

      expect(result.success).toBe(true);
      // Not the default, which is cheaper and would produce a different picture.
      expect(createReservedAiJob).toHaveBeenCalledWith(
        expect.objectContaining({ model: "dear/model", usagePercent: 100 }),
      );
      expect(generateImage).toHaveBeenCalledWith(expect.objectContaining({ model: "dear/model" }));
    });

    it("refuses a rerun once its model has moved to another provider", async () => {
      // The user paid for a picture from this id on OpenRouter. An
      // administrator re-pointing the same id at the Gateway makes it a
      // different service with different behaviour and different billing, so
      // the rerun is not the same request — and resolving by id alone would
      // have dispatched it there without saying so.
      await registerImageModels(true);
      const job = await seedFailedImageJob();
      await upsertAiOperationModel({
        operation: "image.generate",
        modelId: "dear/model",
        provider: "vercel-gateway",
        priceUnits: 44,
        displayName: null,
        sortOrder: 1,
        enabled: true,
        updatedBy: "admin-1",
      });

      const result = await retryJobAction(job.id, "3f1a0d0e-0000-4000-8000-000000000011");

      expect(result).toMatchObject({
        success: false,
        message: "api-errors:aiModelUnavailable",
      });
      expect(createReservedAiJob).not.toHaveBeenCalled();
      expect(generateImage).not.toHaveBeenCalled();
    });

    it("rejects a persisted retry prompt that would require trimming", async () => {
      await registerImageModels(true);
      const job = await createAiJob({
        userId: "user-1",
        kind: "image",
        provider: "openrouter",
        status: "failed",
        inputParams: { prompt: "  a cat  ", aspectRatio: "1:1" },
        usageUnits: 44,
        model: "dear/model",
      });

      const result = await retryJobAction(job.id, crypto.randomUUID());

      expect(result.success).toBe(false);
      expect(createReservedAiJob).not.toHaveBeenCalled();
      expect(generateImage).not.toHaveBeenCalled();
    });

    it("recovers a succeeded existing retry reservation instead of reporting provider error", async () => {
      await registerImageModels(true);
      const job = await seedFailedImageJob();
      vi.mocked(createReservedAiJob).mockResolvedValue({
        ok: true,
        outcome: "existing",
        job: {
          id: "job-existing-retry",
          status: "succeeded",
          resultFileId: "file-existing-retry",
          resultFile: { name: "result.png", mimeType: "image/png" },
        },
      });

      const result = await retryJobAction(job.id, "3f1a0d0e-0000-4000-8000-000000000014");

      expect(result).toMatchObject({
        success: true,
        jobId: "job-existing-retry",
        fileName: "result.png",
        contentType: "image/png",
      });
      expect(generateImage).not.toHaveBeenCalled();
    });

    it("surfaces a failed existing video retry reservation after a lost response", async () => {
      await registerVideoModel();
      const job = await createAiJob({
        userId: "user-1",
        kind: "video",
        provider: "openrouter",
        status: "failed",
        inputParams: {
          prompt: "a cat",
          durationSeconds: 4,
          resolution: "720p",
          aspectRatio: "16:9",
          generateAudio: true,
        },
        usageUnits: 32,
        model: "dear/video",
      });
      vi.mocked(createReservedAiJob).mockResolvedValue({
        ok: true,
        outcome: "existing",
        job: {
          id: "job-failed-video-retry",
          status: "failed",
          resultFileId: null,
          resultFile: null,
        },
      });

      const result = await retryJobAction(job.id, "3f1a0d0e-0000-4000-8000-000000000115");

      expect(result).toMatchObject({
        success: false,
        message: "api-errors:aiProviderError",
        status: "failed",
      });
      expect(result.keepIdempotencyKey).toBeUndefined();
      expect(createAndAttachVideoJob).not.toHaveBeenCalled();
    });

    it("refuses when that model has since been disabled", async () => {
      await registerImageModels(false);
      const job = await seedFailedImageJob();

      const result = await retryJobAction(job.id, "3f1a0d0e-0000-4000-8000-000000000011");

      // Quietly rerunning on the default would charge the default's price for
      // a model the user never chose.
      expect(result.success).toBe(false);
      expect(result.message).toContain("aiModelUnavailable");
      expect(createReservedAiJob).not.toHaveBeenCalled();
      expect(generateImage).not.toHaveBeenCalled();
    });

    it("refuses a retry whose current image capability no longer supports its request", async () => {
      await registerImageModels(true);
      const job = await createAiJob({
        userId: "user-1",
        kind: "image",
        provider: "openrouter",
        status: "failed",
        inputParams: {
          prompt: "a cat",
          aspectRatio: "1:1",
          background: "transparent",
          seed: 7,
        },
        usageUnits: 44,
        model: "dear/model",
      });
      loadAiImageModelCapabilities.mockResolvedValue(
        new Map([
          [
            aiCapabilityKey("openrouter", "dear/model"),
            {
              modelId: "dear/model",
              aspectRatios: ["2:3"],
              backgrounds: ["auto", "opaque"],
              seed: false,
              inputReferences: false,
              maxReferenceImages: 0,
              resolution: false,
            },
          ],
        ]),
      );

      const result = await retryJobAction(job.id, "3f1a0d0e-0000-4000-8000-000000000015");

      expect(result).toMatchObject({
        success: false,
        message: "api-errors:aiModelDoesNotSupportRequest",
      });
      expect(createReservedAiJob).not.toHaveBeenCalled();
      expect(generateImage).not.toHaveBeenCalled();
    });

    it.each([
      {
        request: { aspectRatio: "1:1" },
        capabilities: {
          aspectRatios: ["2:3"],
          backgrounds: ["auto", "opaque", "transparent"],
          seed: true,
        },
      },
      {
        request: { aspectRatio: "1:1", background: "transparent" },
        capabilities: {
          aspectRatios: ["1:1"],
          backgrounds: ["auto", "opaque"],
          seed: true,
        },
      },
      {
        request: { aspectRatio: "1:1", seed: 7 },
        capabilities: {
          aspectRatios: ["1:1"],
          backgrounds: ["auto", "opaque", "transparent"],
          seed: false,
        },
      },
    ] as const)(
      "rejects a retry when its current image capability is withdrawn (%j)",
      async ({ request, capabilities }) => {
        await registerImageModels(true);
        const job = await createAiJob({
          userId: "user-1",
          kind: "image",
          provider: "openrouter",
          status: "failed",
          inputParams: { prompt: "a cat", ...request },
          usageUnits: 44,
          model: "dear/model",
        });
        loadAiImageModelCapabilities.mockResolvedValue(
          new Map([
            [
              aiCapabilityKey("openrouter", "dear/model"),
              {
                modelId: "dear/model",
                ...capabilities,
                inputReferences: false,
                maxReferenceImages: 0,
                resolution: false,
              },
            ],
          ]),
        );

        const result = await retryJobAction(job.id, crypto.randomUUID());

        expect(result).toMatchObject({
          success: false,
          message: "api-errors:aiModelDoesNotSupportRequest",
        });
        expect(createReservedAiJob).not.toHaveBeenCalled();
        expect(generateImage).not.toHaveBeenCalled();
      },
    );

    it("does not normalize an unknown persisted background into a paid auto retry", async () => {
      await registerImageModels(true);
      const job = await createAiJob({
        userId: "user-1",
        kind: "image",
        provider: "openrouter",
        status: "failed",
        inputParams: { prompt: "a cat", aspectRatio: "1:1", background: "future-mode" },
        usageUnits: 44,
        model: "dear/model",
      });

      const result = await retryJobAction(job.id, "3f1a0d0e-0000-4000-8000-000000000016");

      expect(result).toMatchObject({
        success: false,
        message: "api-errors:invalidRequestBody",
      });
      expect(createReservedAiJob).not.toHaveBeenCalled();
      expect(generateImage).not.toHaveBeenCalled();
    });

    it.each(["not-a-seed", -1, 1.5])(
      "rejects an invalid persisted image seed (%s) before reserve/provider",
      async (seed) => {
        await registerImageModels(true);
        const job = await createAiJob({
          userId: "user-1",
          kind: "image",
          provider: "openrouter",
          status: "failed",
          inputParams: { prompt: "a cat", aspectRatio: "1:1", seed },
          usageUnits: 44,
          model: "dear/model",
        });
        const result = await retryJobAction(job.id, crypto.randomUUID());
        expect(result).toMatchObject({ success: false, message: "api-errors:invalidRequestBody" });
        expect(createReservedAiJob).not.toHaveBeenCalled();
        expect(generateImage).not.toHaveBeenCalled();
      },
    );

    it.each([
      { reference: { filename: "legacy.png" } },
      {
        references: [{ filename: "first.png" }, { filename: "second.png" }],
      },
    ])(
      "refuses image retries that contain stored reference metadata (%j) before reserving",
      async (referenceFields) => {
        await registerImageModels(true);
        const job = await createAiJob({
          userId: "user-1",
          kind: "image",
          provider: "openrouter",
          status: "failed",
          inputParams: {
            prompt: "a cat",
            aspectRatio: "1:1",
            ...referenceFields,
          },
          usageUnits: 44,
          model: "dear/model",
        });

        const result = await retryJobAction(job.id, "3f1a0d0e-0000-4000-8000-000000000012");

        expect(result.success).toBe(false);
        expect(result.message).toContain("invalidRequestBody");
        expect(createReservedAiJob).not.toHaveBeenCalled();
        expect(generateImage).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["reference", null],
      ["reference", false],
      ["reference", ""],
      ["references", null],
      ["references", false],
      ["references", ""],
      ["references", 0],
    ] as const)(
      "rejects a present malformed image reference field (%s=%j) before reservation",
      async (field, value) => {
        await registerImageModels(true);
        const inputParams: Record<string, unknown> = {
          prompt: "a cat",
          aspectRatio: "1:1",
          [field]: value,
        };
        const job = await createAiJob({
          userId: "user-1",
          kind: "image",
          provider: "openrouter",
          status: "failed",
          inputParams,
          usageUnits: 44,
          model: "dear/model",
        });

        const result = await retryJobAction(job.id, crypto.randomUUID());

        expect(result).toMatchObject({
          success: false,
          message: "api-errors:invalidRequestBody",
        });
        expect(createReservedAiJob).not.toHaveBeenCalled();
        expect(generateImage).not.toHaveBeenCalled();
      },
    );

    it("does not fall back to legacy size when aspectRatio is present but malformed", async () => {
      await registerImageModels(true);
      const job = await createAiJob({
        userId: "user-1",
        kind: "image",
        provider: "openrouter",
        status: "failed",
        inputParams: {
          prompt: "a cat",
          aspectRatio: null,
          size: "1024x1024",
        },
        usageUnits: 44,
        model: "dear/model",
      });

      const result = await retryJobAction(job.id, crypto.randomUUID());

      expect(result).toMatchObject({
        success: false,
        message: "api-errors:invalidRequestBody",
      });
      expect(createReservedAiJob).not.toHaveBeenCalled();
      expect(generateImage).not.toHaveBeenCalled();
    });

    it.each(["not-a-seed", -1, 1.5])(
      "rejects an invalid persisted video seed (%s) before reserve/provider",
      async (seed) => {
        await registerVideoModel();
        const job = await createAiJob({
          userId: "user-1",
          kind: "video",
          provider: "openrouter",
          status: "failed",
          inputParams: {
            prompt: "a cat",
            durationSeconds: 4,
            resolution: "720p",
            aspectRatio: "16:9",
            seed,
          },
          usageUnits: 32,
          model: "dear/video",
        });
        const result = await retryJobAction(job.id, crypto.randomUUID());
        expect(result).toMatchObject({ success: false, message: "api-errors:invalidRequestBody" });
        expect(createReservedAiJob).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["durationSeconds", "4"],
      ["durationSeconds", 4.5],
      ["durationSeconds", null],
      ["resolution", 123],
      ["resolution", null],
      ["resolution", "bad"],
      ["aspectRatio", 123],
      ["aspectRatio", null],
      ["aspectRatio", "bad"],
      ["generateAudio", "false"],
      ["generateAudio", 0],
      ["generateAudio", null],
      ["firstFrame", null],
      ["firstFrame", false],
      ["firstFrame", {}],
      ["lastFrame", null],
      ["lastFrame", false],
      ["lastFrame", {}],
      ["firstFrame", { filename: "first.png", mimeType: "image/png" }],
      ["lastFrame", { filename: "last.png", mimeType: "image/png" }],
      ["inputReferences", [{ filename: "reference.mp4", mimeType: "video/mp4" }]],
      ["inputReferences", []],
      ["inputReferences", null],
      ["mode", "edit"],
      ["mode", "extend"],
      ["mode", "motion"],
      ["characterImage", { filename: "character.png", mimeType: "image/png" }],
      ["characterImage", null],
    ] as const)(
      "rejects non-replayable video field %s before reservation",
      async (field, value) => {
        await registerVideoModel();
        const inputParams: Record<string, unknown> = {
          prompt: "a cat",
          durationSeconds: 4,
          resolution: "720p",
          aspectRatio: "16:9",
        };
        inputParams[field] = value;
        const job = await createAiJob({
          userId: "user-1",
          kind: "video",
          provider: "openrouter",
          status: "failed",
          inputParams,
          usageUnits: 32,
          model: "dear/video",
        });
        const result = await retryJobAction(job.id, crypto.randomUUID());
        expect(result).toMatchObject({ success: false, message: "api-errors:invalidRequestBody" });
        expect(createReservedAiJob).not.toHaveBeenCalled();
        expect(createAndAttachVideoJob).not.toHaveBeenCalled();
        const history = await listJobsAction();
        expect(history.jobs?.find((entry) => entry.id === job.id)?.canRetry).toBe(false);
      },
    );

    it("rejects a retry when the confirmed job payload changed before reservation", async () => {
      await registerImageModels(true);
      const job = await seedFailedImageJob();
      const expectedPayload = JSON.stringify({
        kind: "image",
        model: "dear/model",
        inputParams: { prompt: "a cat", aspectRatio: "1:1" },
      });
      const stored = (await getAiJobById({ jobId: job.id })) as {
        inputParams: Record<string, unknown>;
      };
      stored.inputParams.prompt = "a dog";

      const result = await retryJobAction(
        job.id,
        "3f1a0d0e-0000-4000-8000-000000000013",
        expectedPayload,
      );

      expect(result).toMatchObject({
        success: false,
        message: "api-errors:aiRequestChanged",
        keepIdempotencyKey: true,
      });
      expect(createReservedAiJob).not.toHaveBeenCalled();
    });
  });
});

describe("shared AI workflows across entry points", () => {
  const modelId = "openai/gpt-image-1";
  const jwtSecret = "shared-image-generation-contract";
  const idempotencyKey = "3f1a0d0e-0000-4000-8000-000000000020";
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  let memory: ReturnType<typeof createInMemoryPrisma>;

  async function registerModel(enabled: boolean) {
    await upsertAiOperationModel({
      operation: "image.generate",
      modelId,
      provider: "openrouter",
      usagePercent: 100,
      priceUnits: 5,
      displayName: null,
      sortOrder: 0,
      enabled,
      updatedBy: "admin-1",
    });
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    memory = createInMemoryPrisma();
    setDbProvider(async () => memory.prisma as never);
    const objects = new Map<string, ArrayBuffer>();
    setR2BucketProvider(() => ({
      put: vi.fn(async (key, bytes) => {
        objects.set(key, bytes as ArrayBuffer);
      }),
      get: vi.fn(async (key) => {
        const bytes = objects.get(key);
        return bytes ? { size: bytes.byteLength, arrayBuffer: async () => bytes } : null;
      }),
      delete: vi.fn(async (key) => {
        objects.delete(key);
      }),
    }));
    vi.stubEnv("JWT_SECRET", jwtSecret);
    vi.stubEnv("PUBLIC_ORIGIN", "https://beutl.example");
    loadAiImageModelCapabilities.mockReset().mockResolvedValue(new Map());
    generateImage
      .mockReset()
      .mockResolvedValue({ b64Json: png.toString("base64"), mediaType: "image/png" });
    // Exercise the shared reservation, persistence and ledger; only the remote
    // quote/provider and storage bucket are replaced for these entry-point tests.
    const credits = await vi.importActual<typeof import("../../packages/api/src/ai/credits")>(
      "../../packages/api/src/ai/credits",
    );
    const storage = await vi.importActual<typeof import("../../packages/api/src/ai/storage")>(
      "../../packages/api/src/ai/storage",
    );
    vi.mocked(createReservedAiJob).mockReset().mockImplementation(credits.createReservedAiJob);
    vi.mocked(saveAiImage).mockReset().mockImplementation(storage.saveAiImage);
    vi.mocked(readAiJsonResult).mockReset().mockImplementation(storage.readAiJsonResult);
    const db = await vi.importActual<typeof import("@beutl/db")>("@beutl/db");
    vi.mocked(getAiJobResultFile).mockReset().mockImplementation(db.getAiJobResultFile);
    vi.spyOn(usageCost, "quoteAiUsageReservation").mockImplementation(async ({ kind }) => ({
      providerCostUsd: 0.1,
      estimatedProviderCostUsd: 0.1,
      operation:
        kind === "stt"
          ? "audio.transcribe"
          : kind === "translation"
            ? "subtitle.translate"
            : kind === "video"
              ? "video.generate"
              : kind === "image_edit"
                ? "image.edit.remove_background"
                : "image.generate",
    }));
    await upsertSubscription({
      userId: "user-1",
      stripeSubscriptionId: "sub_shared_image",
      status: "active",
      planId: "pro",
      billingOfferId: "offer_pro_test",
      currentPeriodStart: new Date(Date.now() - 86_400_000),
      currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
    });
    await registerModel(true);
  });

  afterEach(() => {
    setDbProvider(async () => memory.prisma as never);
    vi.mocked(createReservedAiJob).mockReset();
    vi.mocked(saveAiImage).mockReset();
    vi.mocked(readAiJsonResult).mockReset();
    vi.mocked(getAiJobResultFile).mockReset();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  function form() {
    const data = new FormData();
    data.set("idempotencyKey", idempotencyKey);
    data.set("model", modelId);
    data.set("prompt", "a lighthouse");
    data.set("aspectRatio", "16:9");
    data.set("background", "auto");
    data.set("seed", "42");
    data.set("reference", new File([png], "guide.png", { type: "image/png" }));
    return data;
  }

  async function submit(entry: "web" | "api") {
    if (entry === "web") {
      const result = await generateImageAction({ success: false }, form());
      expect(result.success).toBe(true);
      return result;
    }
    const token = await sign(
      {
        "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": "user-1",
        exp: Math.floor(Date.now() / 1_000) + 300,
      },
      jwtSecret,
      "HS256",
    );
    const response = await new Hono()
      .route("/api/v3/ai/images", images)
      .request("https://beutl.example/api/v3/ai/images", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": idempotencyKey },
        body: form(),
      });
    expect(response.status).toBe(200);
    return await response.json();
  }

  it.each(["web", "api"] as const)(
    "recovers a request first sent through %s after its model is disabled",
    async (firstEntry) => {
      const first = await submit(firstEntry);
      const charged = (await getCreditAccount({ userId: "user-1" })).monthlyUsageUsed;
      expect(charged).toBeGreaterThan(0);
      await registerModel(false);
      loadAiImageModelCapabilities.mockRejectedValue(
        new Error("Replay must not revalidate the disabled model"),
      );

      const recovered = await submit(firstEntry === "web" ? "api" : "web");

      expect(recovered).toMatchObject({
        jobId: first.jobId,
        url: first.url,
        fileName: first.fileName,
        contentType: "image/png",
      });
      expect(createReservedAiJob).toHaveBeenCalledTimes(1);
      expect(generateImage).toHaveBeenCalledTimes(1);
      expect(generateImage).toHaveBeenCalledWith(
        expect.objectContaining({
          model: modelId,
          prompt: "a lighthouse",
          aspectRatio: "16:9",
          seed: 42,
          referenceImages: [{ bytes: expect.any(ArrayBuffer), mimeType: "image/png" }],
        }),
      );
      expect(saveAiImage).toHaveBeenCalledTimes(1);
      expect(memory.state.aiJobs.size).toBe(1);
      expect([...memory.state.aiJobs.values()][0]).toMatchObject({
        status: "succeeded",
        model: modelId,
        inputParams: {
          prompt: "a lighthouse",
          aspectRatio: "16:9",
          seed: 42,
          references: [{ filename: "guide.png" }],
        },
      });
      expect(memory.state.creditTransactions.filter((item) => item.kind === "usage")).toHaveLength(
        1,
      );
      expect(memory.state.creditTransactions.filter((item) => item.kind === "refund")).toHaveLength(
        0,
      );
      expect((await getCreditAccount({ userId: "user-1" })).monthlyUsageUsed).toBe(charged);
    },
  );

  it("refunds a failed Web generation once and retains the public billing error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    generateImage.mockRejectedValue(
      new AiProviderError("private provider billing detail", { httpStatus: 402 }),
    );

    const first = await generateImageAction({ success: false }, form());
    const replay = await generateImageAction({ success: false }, form());

    expect(first).toMatchObject({
      success: false,
      message: "api-errors:aiProviderBillingUnavailable",
    });
    expect(replay).toMatchObject(first);
    expect(generateImage).toHaveBeenCalledTimes(1);
    expect(memory.state.creditTransactions.filter((item) => item.kind === "refund")).toHaveLength(
      1,
    );
    expect((await getCreditAccount({ userId: "user-1" })).monthlyUsageUsed).toBe(0);
    expect([...memory.state.aiJobs.values()][0].status).toBe("failed");
    expect(saveAiImage).not.toHaveBeenCalled();
  });

  it("does not report a terminal Web failure when the refund transaction cannot run", async () => {
    generateImage.mockImplementationOnce(async () => {
      setDbProvider(async () => {
        throw new Error("Database unavailable during refund");
      });
      throw new AiProviderError("Provider response lost");
    });

    await expect(generateImageAction({ success: false }, form())).rejects.toThrow(
      "Database unavailable during refund",
    );

    expect(memory.state.creditTransactions.filter((item) => item.kind === "usage")).toHaveLength(1);
    expect(memory.state.creditTransactions.filter((item) => item.kind === "refund")).toHaveLength(
      0,
    );
    expect([...memory.state.aiJobs.values()][0].status).toBe("running");
  });

  async function registerTextModel(operation: string, enabled = true) {
    await upsertAiOperationModel({
      operation,
      modelId: "test/text-model",
      provider: "openrouter",
      usagePercent: 100,
      priceUnits: 5,
      displayName: null,
      sortOrder: 0,
      enabled,
      updatedBy: "admin-1",
    });
  }

  function textForm(kind: "translation" | "transcription") {
    const data = new FormData();
    data.set("model", "test/text-model");
    data.set("idempotencyKey", idempotencyKey);
    if (kind === "translation") {
      data.set("targetLanguage", "ja");
      data.set("segments", JSON.stringify([{ id: "line-1", text: "Hello" }]));
    } else {
      // One second of mono PCM: duration and identity use the uploaded bytes.
      const wav = Buffer.alloc(44 + 8_000, 128);
      wav.write("RIFF", 0);
      wav.writeUInt32LE(wav.length - 8, 4);
      wav.write("WAVEfmt ", 8);
      wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20);
      wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(8_000, 24);
      wav.writeUInt32LE(8_000, 28);
      wav.writeUInt16LE(1, 32);
      wav.writeUInt16LE(8, 34);
      wav.write("data", 36);
      wav.writeUInt32LE(8_000, 40);
      data.set("file", new File([wav], "speech.wav", { type: "audio/wav" }));
    }
    return data;
  }

  async function submitText(kind: "translation" | "transcription", entry: "web" | "api") {
    const data = textForm(kind);
    if (entry === "web") {
      const action = kind === "translation" ? translateAction : transcribeAction;
      const result = await action({ success: false }, data);
      expect(result.success).toBe(true);
      return result;
    }
    const token = await sign(
      {
        "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": "user-1",
        exp: Math.floor(Date.now() / 1_000) + 300,
      },
      jwtSecret,
      "HS256",
    );
    const response = await new Hono()
      .route("/", kind === "translation" ? translations : transcriptions)
      .request("/", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": idempotencyKey,
          ...(kind === "translation" ? { "content-type": "application/json" } : {}),
        },
        body:
          kind === "translation"
            ? JSON.stringify({
                model: data.get("model"),
                targetLanguage: "ja",
                segments: JSON.parse(String(data.get("segments"))),
              })
            : data,
      });
    expect(response.status).toBe(200);
    return await response.json();
  }

  it.each([
    ["translation", "web"],
    ["translation", "api"],
    ["transcription", "web"],
    ["transcription", "api"],
  ] as const)(
    "recovers %s started by %s through the other entry point without charging again",
    async (kind, entry) => {
      const operation = kind === "translation" ? "subtitle.translate" : "audio.transcribe";
      await registerTextModel(operation);
      translateSegments.mockReset().mockResolvedValue([{ id: "line-1", text: "こんにちは" }]);
      transcribeAudio.mockReset().mockResolvedValue({
        segments: [{ start: 0, end: 1, text: "Hello" }],
        language: "en",
        words: [{ start: 0, end: 1, word: "Hello" }],
      });
      const first = await submitText(kind, entry);
      await registerTextModel(operation, false);

      const replay = await submitText(kind, entry === "web" ? "api" : "web");

      expect(replay).toMatchObject({ jobId: first.jobId, segments: first.segments });
      if (kind === "transcription")
        expect(replay).toMatchObject({ language: "en", words: first.words });
      expect(kind === "translation" ? translateSegments : transcribeAudio).toHaveBeenCalledTimes(1);
      expect(memory.state.aiJobs.size).toBe(1);
      expect(memory.state.creditTransactions.filter((item) => item.kind === "usage")).toHaveLength(
        1,
      );
      expect(memory.state.creditTransactions.filter((item) => item.kind === "refund")).toHaveLength(
        0,
      );
    },
  );

  it.each(["translation", "transcription"] as const)(
    "propagates an unresolved %s refund to preserve recovery",
    async (kind) => {
      await registerTextModel(kind === "translation" ? "subtitle.translate" : "audio.transcribe");
      const provider = kind === "translation" ? translateSegments : transcribeAudio;
      provider.mockReset().mockImplementationOnce(async () => {
        setDbProvider(async () => {
          throw new Error("Database unavailable during refund");
        });
        throw new AiProviderError("Provider response lost");
      });
      const action = kind === "translation" ? translateAction : transcribeAction;

      await expect(action({ success: false }, textForm(kind))).rejects.toThrow(
        "Database unavailable during refund",
      );

      expect(memory.state.creditTransactions.filter((item) => item.kind === "refund")).toHaveLength(
        0,
      );
      expect([...memory.state.aiJobs.values()][0].status).toBe("running");
    },
  );

  it.each(["web", "api"] as const)(
    "recovers an image edit started by %s without a second provider call",
    async (entry) => {
      await upsertAiOperationModel({
        operation: "image.edit.remove_background",
        modelId,
        provider: "openrouter",
        usagePercent: 100,
        priceUnits: 5,
        displayName: null,
        sortOrder: 0,
        enabled: true,
        updatedBy: "admin-1",
      });
      editImage
        .mockReset()
        .mockResolvedValue({ b64Json: png.toString("base64"), mediaType: "image/png" });
      const send = async (target: "web" | "api") => {
        const data = new FormData();
        data.set("model", modelId);
        data.set("idempotencyKey", idempotencyKey);
        data.set("task", "remove_background");
        data.set("file", new File([png], "source.png", { type: "image/png" }));
        if (target === "web") {
          const result = await editImageAction({ success: false }, data);
          expect(result.success).toBe(true);
          return result;
        }
        const token = await sign(
          {
            "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": "user-1",
            exp: Math.floor(Date.now() / 1_000) + 300,
          },
          jwtSecret,
          "HS256",
        );
        const response = await new Hono().route("/", images).request("/edit", {
          method: "POST",
          body: data,
          headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": idempotencyKey },
        });
        expect(response.status).toBe(200);
        return await response.json();
      };

      const first = await send(entry);
      const replay = await send(entry === "web" ? "api" : "web");

      expect(replay).toMatchObject({
        jobId: first.jobId,
        url: first.url,
        contentType: "image/png",
      });
      expect(editImage).toHaveBeenCalledTimes(1);
      expect(memory.state.creditTransactions.filter((item) => item.kind === "usage")).toHaveLength(
        1,
      );
      expect([...memory.state.aiJobs.values()][0]).toMatchObject({
        kind: "image_edit",
        status: "succeeded",
      });
    },
  );

  it.each([402, undefined])(
    "keeps video retry accounting consistent for provider status %s",
    async (httpStatus) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      await upsertAiOperationModel({
        operation: "video.generate",
        modelId: "test/video",
        provider: "openrouter",
        usagePercent: 100,
        priceUnits: 5,
        displayName: null,
        sortOrder: 0,
        enabled: true,
        updatedBy: "admin-1",
      });
      loadAiVideoModelCapabilities.mockReset().mockResolvedValue(new Map());
      const original = await createAiJob({
        userId: "user-1",
        kind: "video",
        provider: "openrouter",
        status: "failed",
        usageUnits: 1,
        model: "test/video",
        inputParams: { prompt: "a lighthouse", durationSeconds: 4, resolution: "720p" },
      });
      createAndAttachVideoJob.mockRejectedValue(
        new AiProviderError("Provider outcome", { httpStatus }),
      );

      const result = await retryJobAction(original.id, idempotencyKey);

      expect(result.success).toBe(httpStatus === undefined);
      const retried = [...memory.state.aiJobs.values()].find((job) => job.id !== original.id)!;
      expect(retried.status).toBe(httpStatus === 402 ? "failed" : "queued");
      expect(memory.state.creditTransactions.filter((item) => item.kind === "refund")).toHaveLength(
        httpStatus === 402 ? 1 : 0,
      );
      if (httpStatus === 402)
        expect(result.message).toBe("api-errors:aiProviderBillingUnavailable");
      else expect(result.jobId).toBe(retried.id);
    },
  );
});
