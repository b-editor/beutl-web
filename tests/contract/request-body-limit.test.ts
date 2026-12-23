import { describe, expect, it } from "vite-plus/test";
import {
  MAX_AGENT_FEEDBACK_REQUEST_BYTES,
  MAX_API_JSON_REQUEST_BYTES,
  MAX_AUTH_REQUEST_BODY_BYTES,
  MAX_INTERNAL_STORAGE_FINISH_BODY_BYTES,
  MAX_INTERNAL_STORAGE_START_BODY_BYTES,
  MAX_PACKAGE_IMAGE_BYTES,
  MAX_PACKAGE_PUBLISH_BYTES,
  MAX_REQUEST_BODY_BYTES,
  MAX_SETTINGS_SYNC_DOCUMENT_BYTES,
  MAX_SETTINGS_SYNC_REQUEST_BYTES,
  MAX_STRIPE_WEBHOOK_BODY_BYTES,
  RequestBodyLimitExceededError,
  STORAGE_UPLOAD_MAX_PART_BYTES,
  boundedBody,
  requestBodyLimit,
} from "@beutl/core";

async function drain(stream: ReadableStream<Uint8Array>): Promise<number> {
  const reader = stream.getReader();
  let seen = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) return seen;
    seen += next.value.byteLength;
  }
}

function streamOf(chunks: number[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const size of chunks) controller.enqueue(new Uint8Array(size));
      controller.close();
    },
  });
}

describe("what one request body may come to", () => {
  it("gives a page's Server Action the whole", () => {
    // パッケージの送信はここを通る。縮めると送れなくなる。
    expect(requestBodyLimit("/ja/dashboard/developer/projects/beutl/release")).toBe(
      MAX_REQUEST_BODY_BYTES,
    );
    expect(requestBodyLimit("/ja/dashboard")).toBe(MAX_REQUEST_BODY_BYTES);
  });

  it("uses an explicit method and path matrix before OpenNext buffering", () => {
    expect(requestBodyLimit("/api/auth/sign-in/email", "POST")).toBe(MAX_AUTH_REQUEST_BODY_BYTES);
    expect(requestBodyLimit("/api/stripe/webhook", "POST")).toBe(MAX_STRIPE_WEBHOOK_BODY_BYTES);
    expect(requestBodyLimit("/api/internal/storage/uploads", "POST")).toBe(
      MAX_INTERNAL_STORAGE_START_BODY_BYTES,
    );
    expect(requestBodyLimit("/api/internal/storage/uploads/upload-1", "POST")).toBe(
      MAX_INTERNAL_STORAGE_FINISH_BODY_BYTES,
    );
    expect(requestBodyLimit("/api/internal/storage/uploads/upload-1/parts/1", "PUT")).toBe(
      STORAGE_UPLOAD_MAX_PART_BYTES,
    );

    // A feedback report is prose that a client may escape as \uXXXX. Without
    // its own entry it would be cut at the JSON cap before the route runs.
    expect(MAX_AGENT_FEEDBACK_REQUEST_BYTES).toBeGreaterThan(MAX_API_JSON_REQUEST_BYTES);
    expect(requestBodyLimit("/api/v3/feedback", "POST")).toBe(MAX_AGENT_FEEDBACK_REQUEST_BYTES);
    expect(requestBodyLimit("/api/v3/feedback", "GET")).toBe(MAX_API_JSON_REQUEST_BYTES);
    expect(requestBodyLimit("/api/v1/account/createAuthUri", "POST")).toBe(
      MAX_API_JSON_REQUEST_BYTES,
    );
    expect(requestBodyLimit("/api/internal/storage/uploads/upload-1/parts/1", "POST")).toBe(
      MAX_API_JSON_REQUEST_BYTES,
    );
    expect(requestBodyLimit("/api/unknown", "POST")).toBe(MAX_API_JSON_REQUEST_BYTES);
  });

  it("gives a settings sync write room for a whole document and nothing else", () => {
    // Without its own entry a document over 32 KiB would be refused by the
    // JSON cap before the route could judge it against the document cap.
    expect(MAX_SETTINGS_SYNC_REQUEST_BYTES).toBeGreaterThan(MAX_SETTINGS_SYNC_DOCUMENT_BYTES);
    for (const path of [
      "/api/v3/settings-sync/settings",
      "/api/v3/settings-sync/prompt-library/",
    ]) {
      expect(requestBodyLimit(path, "PUT"), path).toBe(MAX_SETTINGS_SYNC_REQUEST_BYTES);
    }
    for (const [method, path] of [
      ["POST", "/api/v3/settings-sync/settings"],
      ["PATCH", "/api/v3/settings-sync/settings"],
      ["PUT", "/api/v3/settings-sync"],
      ["DELETE", "/api/v3/settings-sync"],
      ["DELETE", "/api/v3/settings-sync/settings"],
      ["PUT", "/api/v3/settings-sync/settings/extra"],
      ["PUT", "/api/v2/settings-sync/settings"],
    ] as const) {
      expect(requestBodyLimit(path, method), `${method} ${path}`).toBe(MAX_API_JSON_REQUEST_BYTES);
    }
  });

  it("lets an escaped long feedback report through the feedback cap", async () => {
    const escaped = "\\u3042".repeat(6000);
    const bytes = new TextEncoder().encode(
      `{"category":"bug_report","title":"Long report","message":"${escaped}"}`,
    );
    expect(bytes.byteLength).toBeGreaterThan(MAX_API_JSON_REQUEST_BYTES);
    expect(bytes.byteLength).toBeLessThan(MAX_AGENT_FEEDBACK_REQUEST_BYTES);
    await expect(
      drain(boundedBody(streamOf([bytes.byteLength]), MAX_AGENT_FEEDBACK_REQUEST_BYTES)),
    ).resolves.toBe(bytes.byteLength);
  });
});

describe("counting a body that does not say how long it is", () => {
  it("passes a body that stays inside the limit", async () => {
    await expect(drain(boundedBody(streamOf([100, 100, 100]), 1024))).resolves.toBe(300);
  });

  it("cuts a body that runs past it", async () => {
    // 名乗った長さは信じない——名乗らずに送ることも、名乗った以上に送ることも
    // できる。抱えたまま増え続けるより、切るほうがいい。
    await expect(drain(boundedBody(streamOf([600, 600]), 1000))).rejects.toBeInstanceOf(
      RequestBodyLimitExceededError,
    );
  });

  it("cuts on the chunk that crosses the line, not after the whole body", async () => {
    let produced = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        produced += 256;
        controller.enqueue(new Uint8Array(256));
      },
    });

    await expect(drain(boundedBody(endless, 1024))).rejects.toThrow();
    expect(produced).toBeLessThan(2048);
  });
});

describe("package publish body limit", () => {
  it("lets the app send a .nupkg as large as a NuGet push, on that route alone", () => {
    expect(requestBodyLimit("/api/v3/packages", "PUT")).toBe(MAX_PACKAGE_PUBLISH_BYTES);
    expect(requestBodyLimit("/api/v3/packages", "POST")).toBe(MAX_API_JSON_REQUEST_BYTES);
    expect(requestBodyLimit("/api/v3/packages/Some.Package", "PUT")).toBe(
      MAX_API_JSON_REQUEST_BYTES,
    );
    expect(MAX_PACKAGE_PUBLISH_BYTES).toBeLessThan(MAX_REQUEST_BODY_BYTES);
  });
});

describe("package image body limit", () => {
  it("lets the app send a project's icon and screenshots, on those routes alone", () => {
    expect(requestBodyLimit("/api/v3/developer/packages/Some.Package/icon", "PUT")).toBe(
      MAX_PACKAGE_IMAGE_BYTES,
    );
    expect(requestBodyLimit("/api/v3/developer/packages/Some.Package/screenshots", "POST")).toBe(
      MAX_PACKAGE_IMAGE_BYTES,
    );
    expect(MAX_PACKAGE_IMAGE_BYTES).toBe(10 * 1024 * 1024);
  });

  it("keeps the JSON cap for the owner API's other routes", () => {
    for (const [method, path] of [
      ["POST", "/api/v3/developer/packages/Some.Package/icon"],
      ["PUT", "/api/v3/developer/packages/Some.Package/screenshots"],
      ["PUT", "/api/v3/developer/packages/Some.Package/screenshots/order"],
      ["PATCH", "/api/v3/developer/packages/Some.Package"],
      ["POST", "/api/v3/developer/packages"],
      ["PATCH", "/api/v3/developer/packages/Some.Package/releases/1.0.0"],
      ["PUT", "/api/v3/developer/packages/Some/Package/icon"],
    ]) {
      expect(requestBodyLimit(path, method)).toBe(MAX_API_JSON_REQUEST_BYTES);
    }
  });
});
