import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const db = vi.hoisted(() => ({
  consumeAuthEmailSendLimits: vi.fn(),
  createFeedback: vi.fn(),
  getDb: vi.fn(),
  pruneAuthEmailSendLimits: vi.fn(),
}));
const auth = vi.hoisted(() => ({ getUserId: vi.fn() }));

vi.mock("@beutl/db", () => db);
vi.mock("../../packages/api/src/api/auth", () => auth);
vi.mock("../../packages/api/src/api/error", () => ({
  apiErrorResponse: async (code: string) => ({ error_code: code }),
}));

import app from "../../packages/api/src/v3/feedback";

const input = {
  category: "bug_report",
  title: "split_elements reports a cut that did not happen",
  message: "Passing a time between two clips created no element and returned the unchanged id.",
  tool: "split_elements",
  errorCode: "validation_rejected",
  appVersion: "2.0.0-preview.18",
  os: "macOS 15.6",
  traceId: "trace-1",
};

function post(body: unknown, headers: Record<string, string> = {}) {
  return app.request("/", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": "203.0.113.7",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.getUserId.mockResolvedValue(null);
  db.consumeAuthEmailSendLimits.mockResolvedValue({ allowed: true });
  db.createFeedback.mockImplementation(async (value: { id?: string }) => ({
    id: "feedback-1",
    ...value,
  }));
});

describe("agent feedback API", () => {
  it("stores an anonymous agent report with its context in the message", async () => {
    const response = await post(input);

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: "feedback-1" });
    expect(db.createFeedback).toHaveBeenCalledExactlyOnceWith({
      name: "Beutl Agent",
      email: "noreply@beditor.net",
      category: "BUG_REPORT",
      userId: null,
      message: [
        "[Agent feedback] split_elements reports a cut that did not happen",
        "",
        "Passing a time between two clips created no element and returned the unchanged id.",
        "",
        "---",
        "tool: split_elements",
        "error: validation_rejected",
        "version: 2.0.0-preview.18",
        "os: macOS 15.6",
        "trace: trace-1",
      ].join("\n"),
    });
    expect(db.pruneAuthEmailSendLimits).toHaveBeenCalledOnce();
  });

  it("attributes a signed-in report to the account without taking an email from the agent", async () => {
    auth.getUserId.mockResolvedValue("user-1");
    db.getDb.mockReturnValue({
      user: {
        findUnique: vi.fn(async () => ({ name: "Yuto", email: "yuto@example.com" })),
      },
    });

    const response = await post({
      category: "feature_request",
      title: "Add a mute tool",
      message: "A clip mute tool is missing.",
    });

    expect(response.status).toBe(201);
    expect(db.createFeedback).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Yuto",
        email: "yuto@example.com",
        category: "FEATURE_REQUEST",
        userId: "user-1",
      }),
    );
  });

  it("rejects an invalid category before consuming a rate limit", async () => {
    const response = await post({ ...input, category: "bug" });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error_code: "invalidRequestBody" });
    expect(db.consumeAuthEmailSendLimits).not.toHaveBeenCalled();
    expect(db.createFeedback).not.toHaveBeenCalled();
  });

  it("reports a rate limit with Retry-After and does not store the report", async () => {
    db.consumeAuthEmailSendLimits.mockResolvedValue({ allowed: false, retryAfter: 64 });

    const response = await post(input);

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("64");
    expect(await response.json()).toEqual({ error_code: "feedbackRateLimited" });
    expect(db.createFeedback).not.toHaveBeenCalled();
  });

  it("does not let an agent supply an identity or an unknown field", async () => {
    const response = await post({ ...input, email: "agent@example.com" });

    expect(response.status).toBe(400);
    expect(db.createFeedback).not.toHaveBeenCalled();
  });

  it("accepts a report whose escaped Japanese prose exceeds the default JSON cap", async () => {
    const message = "\\u3042".repeat(6000);
    const response = await app.request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.7",
      },
      body: `{"category":"bug_report","title":"Long report","message":"${message}"}`,
    });

    expect(response.status).toBe(201);
    expect(db.createFeedback).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("ああ"),
      }),
    );
  });

  it("keeps the context block out when the agent names none", async () => {
    const response = await post({
      category: "other",
      title: "Note",
      message: "Nothing else to add.",
    });

    expect(response.status).toBe(201);
    expect(db.createFeedback).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "[Agent feedback] Note\n\nNothing else to add.",
      }),
    );
  });
});
