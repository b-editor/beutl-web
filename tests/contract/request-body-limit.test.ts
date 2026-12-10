import { describe, expect, it } from "vite-plus/test";
import {
  MAX_AGENT_FEEDBACK_REQUEST_BYTES,
  MAX_AI_IMAGE_UPLOAD_BYTES,
  MAX_AI_SOURCE_VIDEO_UPLOAD_BYTES,
  MAX_AI_VIDEO_INPUT_VIDEOS_TOTAL_BYTES,
  MAX_AI_VIDEO_INPUT_REFERENCES_TOTAL_BYTES,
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
  aiApiMultipartBodyLimit,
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
  it("gives an AI screen its own files' worth and everything else the whole", () => {
    expect(requestBodyLimit("/ja/dashboard/ai/edit")).toBeGreaterThan(MAX_AI_IMAGE_UPLOAD_BYTES);
    expect(requestBodyLimit("/ja/dashboard/ai/edit")).toBeLessThan(MAX_REQUEST_BODY_BYTES);
    // パッケージの送信はここを通る。縮めると送れなくなる。
    expect(requestBodyLimit("/ja/dashboard/developer/projects/beutl/release")).toBe(
      MAX_REQUEST_BODY_BYTES,
    );
    // Server Action は URL では選ばれないので、AI の Action はここへも送れる
    // ——そちらは全体の上限で受ける。
    expect(requestBodyLimit("/ja/dashboard")).toBe(MAX_REQUEST_BODY_BYTES);
  });

  it("accepts a maximum-size reference clip without summing every media budget", async () => {
    const path = "/api/v3/ai/videos/frames";
    const cap = aiApiMultipartBodyLimit(path)!;
    expect(cap).toBeGreaterThan(MAX_AI_VIDEO_INPUT_VIDEOS_TOTAL_BYTES);
    expect(cap).toBeLessThan(MAX_AI_VIDEO_INPUT_REFERENCES_TOTAL_BYTES + 1024 * 1024);
    expect(requestBodyLimit(path, "POST", "multipart/form-data; boundary=x")).toBe(cap);
    await expect(
      drain(boundedBody(streamOf([MAX_AI_VIDEO_INPUT_VIDEOS_TOTAL_BYTES, 1024]), cap)),
    ).resolves.toBe(MAX_AI_VIDEO_INPUT_VIDEOS_TOTAL_BYTES + 1024);
    await expect(drain(boundedBody(streamOf([cap, 1]), cap))).rejects.toBeInstanceOf(
      RequestBodyLimitExceededError,
    );
  });

  it("uses an explicit method and path matrix before OpenNext buffering", () => {
    expect(requestBodyLimit("/api/auth/sign-in/email", "POST", "application/json")).toBe(
      MAX_AUTH_REQUEST_BODY_BYTES,
    );
    expect(requestBodyLimit("/api/stripe/webhook", "POST", "application/json")).toBe(
      MAX_STRIPE_WEBHOOK_BODY_BYTES,
    );
    expect(requestBodyLimit("/api/internal/storage/uploads", "POST", "application/json")).toBe(
      MAX_INTERNAL_STORAGE_START_BODY_BYTES,
    );
    expect(
      requestBodyLimit("/api/internal/storage/uploads/upload-1", "POST", "application/json"),
    ).toBe(MAX_INTERNAL_STORAGE_FINISH_BODY_BYTES);
    expect(
      requestBodyLimit(
        "/api/internal/storage/uploads/upload-1/parts/1",
        "PUT",
        "application/octet-stream",
      ),
    ).toBe(STORAGE_UPLOAD_MAX_PART_BYTES);

    const transcriptionPath = "/api/v3/ai/transcriptions";
    const transcriptionCap = aiApiMultipartBodyLimit(transcriptionPath);
    expect(
      requestBodyLimit(
        "/api/internal/ai/transcriptions",
        "POST",
        "multipart/form-data; boundary=x",
      ),
    ).toBe(transcriptionCap);
    expect(requestBodyLimit(transcriptionPath, "POST", "multipart/form-data; boundary=x")).toBe(
      transcriptionCap,
    );
    // The three modes that carry a video. Without an entry of their own they
    // fall through to the JSON cap, which is 32 KiB — small enough that no
    // video and no character picture could ever be sent, and the request is
    // refused before the route sees it.
    for (const mode of ["edit", "extend", "motion"] as const) {
      const path = `/api/v3/ai/videos/${mode}`;
      const cap = aiApiMultipartBodyLimit(path);
      expect(cap, mode).not.toBeNull();
      expect(cap!, mode).toBeGreaterThan(MAX_AI_SOURCE_VIDEO_UPLOAD_BYTES);
      expect(requestBodyLimit(path, "POST", "multipart/form-data; boundary=x"), mode).toBe(cap);
    }
    // Motion also carries the character picture, so its body holds both.
    expect(aiApiMultipartBodyLimit("/api/v3/ai/videos/motion")!).toBeGreaterThan(
      aiApiMultipartBodyLimit("/api/v3/ai/videos/edit")!,
    );

    // A feedback report is prose that a client may escape as \uXXXX. Without
    // its own entry it would be cut at the JSON cap before the route runs.
    expect(MAX_AGENT_FEEDBACK_REQUEST_BYTES).toBeGreaterThan(MAX_API_JSON_REQUEST_BYTES);
    expect(requestBodyLimit("/api/v3/feedback", "POST", "application/json")).toBe(
      MAX_AGENT_FEEDBACK_REQUEST_BYTES,
    );
    expect(requestBodyLimit("/api/v3/feedback", "GET", "application/json")).toBe(
      MAX_API_JSON_REQUEST_BYTES,
    );
    expect(requestBodyLimit("/api/v1/account/createAuthUri", "POST", "application/json")).toBe(
      MAX_API_JSON_REQUEST_BYTES,
    );
    expect(
      requestBodyLimit(
        "/api/internal/storage/uploads/upload-1/parts/1",
        "POST",
        "application/octet-stream",
      ),
    ).toBe(MAX_API_JSON_REQUEST_BYTES);
    expect(requestBodyLimit("/api/unknown", "POST", "application/octet-stream")).toBe(
      MAX_API_JSON_REQUEST_BYTES,
    );
  });

  it("gives a settings sync write room for a whole document and nothing else", () => {
    // Without its own entry a document over 32 KiB would be refused by the
    // JSON cap before the route could judge it against the document cap.
    expect(MAX_SETTINGS_SYNC_REQUEST_BYTES).toBeGreaterThan(MAX_SETTINGS_SYNC_DOCUMENT_BYTES);
    for (const path of [
      "/api/v3/settings-sync/settings",
      "/api/v3/settings-sync/prompt-library/",
    ]) {
      expect(requestBodyLimit(path, "PUT", "application/json"), path).toBe(
        MAX_SETTINGS_SYNC_REQUEST_BYTES,
      );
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
      expect(requestBodyLimit(path, method, "application/json"), `${method} ${path}`).toBe(
        MAX_API_JSON_REQUEST_BYTES,
      );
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
    expect(requestBodyLimit("/api/v3/packages", "PUT", "application/octet-stream")).toBe(
      MAX_PACKAGE_PUBLISH_BYTES,
    );
    expect(requestBodyLimit("/api/v3/packages", "POST", "application/octet-stream")).toBe(
      MAX_API_JSON_REQUEST_BYTES,
    );
    expect(
      requestBodyLimit("/api/v3/packages/Some.Package", "PUT", "application/octet-stream"),
    ).toBe(MAX_API_JSON_REQUEST_BYTES);
    expect(MAX_PACKAGE_PUBLISH_BYTES).toBeLessThan(MAX_REQUEST_BODY_BYTES);
  });
});

describe("package image body limit", () => {
  it("lets the app send a project's icon and screenshots, on those routes alone", () => {
    for (const type of ["image/png", "image/jpeg", "application/octet-stream", null]) {
      expect(requestBodyLimit("/api/v3/developer/packages/Some.Package/icon", "PUT", type)).toBe(
        MAX_PACKAGE_IMAGE_BYTES,
      );
      expect(
        requestBodyLimit("/api/v3/developer/packages/Some.Package/screenshots", "POST", type),
      ).toBe(MAX_PACKAGE_IMAGE_BYTES);
    }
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
      expect(requestBodyLimit(path, method, "application/json")).toBe(MAX_API_JSON_REQUEST_BYTES);
    }
  });
});
