import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const auth = vi.hoisted(() => ({ getUserId: vi.fn() }));
const push = vi.hoisted(() => ({ pushNugetPackage: vi.fn() }));
const audit = vi.hoisted(() => ({ addRequestAuditLog: vi.fn() }));
const limits = vi.hoisted(() => ({ consumeRateLimits: vi.fn() }));

vi.mock("../../packages/api/src/api/auth", () => auth);
vi.mock("../../packages/api/src/api/rate-limit", () => limits);
vi.mock("../../packages/api/src/api/error", () => ({
  apiErrorResponse: async (code: string) => ({ error_code: code }),
}));
vi.mock("../../packages/api/src/api/audit-log", async (original) => ({
  ...(await original<typeof import("../../packages/api/src/api/audit-log")>()),
  addRequestAuditLog: audit.addRequestAuditLog,
}));
vi.mock("../../packages/api/src/nuget/push", async (original) => ({
  ...(await original<typeof import("../../packages/api/src/nuget/push")>()),
  pushNugetPackage: push.pushNugetPackage,
}));

import { ReleaseIdentityConflictError } from "@beutl/db";
import { InvalidNugetPackageError } from "../../packages/api/src/nuget/archive";
import {
  NugetOwnershipError,
  NugetUnknownPackageError,
  NugetVersionLimitError,
} from "../../packages/api/src/nuget/push";
import app from "../../packages/api/src/v3/packages";

// The Beutl app publishes a .nupkg its user approved with its session, not a NuGet API key (b-editor/beutl-web#373).
function publish() {
  return app.request("/", {
    method: "PUT",
    body: new Blob([new Uint8Array([1, 2, 3])]),
    headers: { "content-type": "application/octet-stream" },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.getUserId.mockResolvedValue("owner");
  limits.consumeRateLimits.mockResolvedValue(true);
  push.pushNugetPackage.mockResolvedValue({ kind: "created" });
});

describe("PUT /api/v3/packages", () => {
  it("needs a signed-in user and reads nothing without one", async () => {
    auth.getUserId.mockResolvedValue(null);
    const response = await publish();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error_code: "authenticationIsRequired" });
    expect(push.pushNugetPackage).not.toHaveBeenCalled();
  });

  it("pushes as the signed-in user, to an existing project only", async () => {
    const response = await publish();
    expect(response.status).toBe(201);
    expect(push.pushNugetPackage).toHaveBeenCalledWith(
      expect.any(Request),
      "owner",
      expect.anything(),
      { requireExistingPackage: true, onPublished: expect.any(Function) },
    );
  });

  // The dashboard writes these two entries for a release it creates and publishes (b-editor/beutl-web#394).
  it("records the release it published as the dashboard does", async () => {
    push.pushNugetPackage.mockImplementation(async (_request, _userId, _execution, options) => {
      await options.onPublished({ id: "release-1", packageId: "package-1", version: "1.2.0" });
      return { kind: "created" };
    });
    const response = await publish();
    expect(response.status).toBe(201);
    expect(audit.addRequestAuditLog.mock.calls).toEqual([
      [
        expect.any(Request),
        {
          userId: "owner",
          action: "developer.createRelease",
          details: "packageId: package-1, releaseId: release-1, version: 1.2.0",
        },
      ],
      [
        expect.any(Request),
        { userId: "owner", action: "developer.publishRelease", details: "releaseId: release-1" },
      ],
    ]);
  });

  it("records nothing for a push that published nothing", async () => {
    push.pushNugetPackage.mockResolvedValue({ kind: "overQuota" });
    await publish();
    push.pushNugetPackage.mockRejectedValue(new NugetOwnershipError());
    await publish();
    expect(audit.addRequestAuditLog).not.toHaveBeenCalled();
  });

  it.each([
    [new NugetUnknownPackageError(), 404, "packageNotFound"],
    [new NugetOwnershipError(), 403, "doNotHavePermissions"],
    [new NugetVersionLimitError(), 403, "unknown"],
    [new ReleaseIdentityConflictError(), 409, "releaseVersionAlreadyExists"],
    [new InvalidNugetPackageError("Missing package"), 400, "invalidPackageFile"],
  ])("answers a refused push with an API error (%o)", async (error, status, code) => {
    push.pushNugetPackage.mockRejectedValue(error);
    const response = await publish();
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error_code: code });
  });

  it("stores nothing for a user who pushes too often", async () => {
    limits.consumeRateLimits.mockResolvedValue(false);
    expect((await publish()).status).toBe(429);
    expect(limits.consumeRateLimits).toHaveBeenCalledWith(expect.anything(), [
      { key: "nuget-push-hour:owner", max: 300, windowMilliseconds: 3_600_000 },
    ]);
    expect(push.pushNugetPackage).not.toHaveBeenCalled();
  });

  it("reports a full storage", async () => {
    push.pushNugetPackage.mockResolvedValue({ kind: "quotaExceeded" });
    const response = await publish();
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error_code: "storageQuotaExceeded" });
  });
});
