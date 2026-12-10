import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { trustedClientAddress } from "@beutl/core";
import { addAuditLog } from "@beutl/next/audit-log";
import { addRequestAuditLog } from "../../packages/api/src/api/audit-log";

// The audit log records the address Cloudflare saw, never one the client wrote (#397). Cloudflare overwrites
// cf-connecting-ip; x-real-ip and X-Forwarded-For reach the app as the client sent them.

const mocks = vi.hoisted(() => ({
  createAuditLog: vi.fn(async () => ({})),
  headers: new Headers(),
}));

vi.mock("@beutl/db", async (original) => ({
  ...(await original<object>()),
  createAuditLog: mocks.createAuditLog,
}));
vi.mock("next/headers", () => ({ headers: async () => mocks.headers }));

const FORGED = { "x-real-ip": "198.51.100.1", "x-forwarded-for": "198.51.100.2, 203.0.113.9" };

beforeEach(() => {
  mocks.createAuditLog.mockClear();
});

describe("trustedClientAddress", () => {
  it("takes the address Cloudflare set", () => {
    expect(trustedClientAddress(new Headers({ "cf-connecting-ip": " 203.0.113.7 " }))).toBe(
      "203.0.113.7",
    );
  });

  it("ignores addresses the client wrote", () => {
    expect(trustedClientAddress(new Headers(FORGED))).toBeNull();
    expect(
      trustedClientAddress(new Headers({ ...FORGED, "cf-connecting-ip": "2001:db8::7" })),
    ).toBe("2001:db8::7");
  });

  it("is null without the header or with an empty one", () => {
    expect(trustedClientAddress(new Headers())).toBeNull();
    expect(trustedClientAddress(new Headers({ "cf-connecting-ip": " " }))).toBeNull();
  });
});

describe.each([
  [
    "the dashboard's addAuditLog",
    async (headers: Headers) => {
      mocks.headers = headers;
      await addAuditLog({ userId: "user", action: "developer.updatePackage", details: "d" });
    },
  ],
  [
    "the owner API's addRequestAuditLog",
    async (headers: Headers) => {
      await addRequestAuditLog(new Request("https://beutl.test/", { headers }), {
        userId: "user",
        action: "developer.updatePackage",
        details: "d",
      });
    },
  ],
])("%s", (_name, record) => {
  it("records the address Cloudflare saw, not a forged one", async () => {
    await record(
      new Headers({
        ...FORGED,
        "cf-connecting-ip": "203.0.113.7",
        "user-agent": "Beutl/2.0",
        "Mod-CF-Client-Port": "443",
      }),
    );
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ ipAddress: "203.0.113.7", userAgent: "Beutl/2.0", port: "443" }),
    );
  });

  it("records no address when only forged ones arrive", async () => {
    await record(new Headers(FORGED));
    expect(mocks.createAuditLog).toHaveBeenCalledWith(expect.objectContaining({ ipAddress: null }));
  });
});
