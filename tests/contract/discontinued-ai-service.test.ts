import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { sign } from "hono/jwt";
import { api } from "@beutl/api/app";
import { setDbProvider } from "@beutl/db";
import { createInMemoryPrisma } from "../stubs/in-memory-prisma";

// Beutl 2.0.0-preview.8 to preview.23 still call the AI service. What they get
// must let them say that it ended, and must not break the storage information
// that comes in the same answer.
const USER = "released-desktop-user";
const SECRET = "discontinued-ai-contract-test-secret";

describe("the discontinued AI service", () => {
  beforeEach(() => {
    vi.stubEnv("JWT_SECRET", SECRET);
    vi.stubEnv("JWT_ISSUER", "");
    vi.stubEnv("JWT_AUDIENCE", "");
    const memory = createInMemoryPrisma();
    setDbProvider(async () => memory.prisma as never);
  });
  afterEach(() => vi.unstubAllEnvs());

  async function authorization() {
    const token = await sign(
      {
        "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": USER,
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      SECRET,
      "HS256",
    );
    return { Authorization: `Bearer ${token}` };
  }

  it.each([
    ["GET", "/jobs?limit=20"],
    ["GET", "/jobs/job-1/result"],
    ["GET", "/capabilities"],
    ["POST", "/images"],
    ["POST", "/images/edit"],
    ["POST", "/transcriptions"],
    ["POST", "/translations"],
    ["POST", "/videos/frames"],
    ["DELETE", "/jobs/job-1"],
  ])("answers %s /api/v3/ai%s with 410 and the error envelope", async (method, path) => {
    const response = await api.request(`/api/v3/ai${path}`, {
      method,
      headers: await authorization(),
    });

    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({
      error_code: "aiServiceDiscontinued",
      message: expect.any(String),
      documentation_url: null,
    });
  });

  it("keeps every field that a released app needs in the entitlements", async () => {
    const response = await api.request("/api/v3/user/entitlements", {
      headers: await authorization(),
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      plan: null,
      subscriptionStatus: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      grant: null,
      canUseAi: false,
      balance: {
        monthlyUsage: { usedPercent: 0, remainingPercent: 100, isExhausted: false },
        additionalCredits: 0,
        hasAdditionalCreditDebt: false,
      },
      availability: expect.any(Object),
      modelAvailability: {},
      storage: expect.objectContaining({ plan: null, usedBytes: 0, canUpload: true }),
    });
    // A released app takes an operation that is missing here as one it may offer.
    expect(body.availability).toEqual(
      Object.fromEntries(
        [
          "image.generate",
          "image.edit.remove_background",
          "image.edit.upscale",
          "image.edit.restyle",
          "image.edit.remove_object",
          "image.edit.outpaint",
          "video.generate",
          "video.edit",
          "video.extend",
          "video.motion",
          "audio.transcribe",
          "subtitle.translate",
        ].map((operation) => [operation, false]),
      ),
    );
  });

  it("refuses every operation that a released app asks about", async () => {
    const ask = async (headers: Record<string, string>) =>
      await api.request("/api/v3/user/ai-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ operation: "image.generate" }),
      });

    const answer = await ask(await authorization());
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ available: false });
    expect((await ask({})).status).toBe(401);
  });
});
