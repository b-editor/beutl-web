import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { setDbProvider } from "@beutl/db";

vi.mock("@/lib/better-auth", () => ({
  auth: {
    api: { getSession: async () => ({ user: { id: "owner" }, session: { id: "current" } }) },
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@beutl/next/language", () => ({ getLanguage: async () => "en" }));
vi.mock("@beutl/i18n", () => ({ getTranslation: async () => ({ t: (key: string) => key }) }));

import {
  deletePasskey,
  removeAccount,
} from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/actions";
import { wasSignInMethodRemoved } from "@beutl/db";

type Entry = { userId: string; action: string; details: string };
let entries: Entry[];
let signedInAt: Date;
const db = {
  $transaction: async (work: (tx: unknown) => unknown) => work(db),
  account: {
    findMany: async () => [
      { providerId: "github", accountId: "1" },
      { providerId: "google", accountId: "2" },
    ],
    deleteMany: vi.fn(async () => ({ count: 1 })),
  },
  passkey: { findMany: async () => [{ credentialID: "key" }], delete: vi.fn() },
  session: {
    deleteMany: vi.fn(),
    findFirst: async () => ({ createdAt: signedInAt }),
  },
  auditLog: {
    create: async ({ data }: { data: Entry }) => entries.push(data),
    findFirst: async ({ where }: { where: Entry }) =>
      entries.find(
        (entry) =>
          entry.userId === where.userId &&
          entry.action === where.action &&
          entry.details === where.details,
      ) ?? null,
  },
};
const otherSessions = { where: { userId: "owner", id: { not: "current" } } };

beforeEach(() => {
  vi.clearAllMocks();
  entries = [];
  signedInAt = new Date();
  setDbProvider(async () => db as never);
});

describe("removing a sign-in method", () => {
  it("ends the other sessions and remembers the removed identity", async () => {
    const form = new FormData();
    form.set("providerId", "github");
    form.set("accountId", "1");
    await expect(removeAccount({}, form)).resolves.toEqual({ success: true });
    expect(db.account.deleteMany).toHaveBeenCalledWith({
      where: { userId: "owner", accountId: "1", providerId: "github" },
    });
    expect(db.session.deleteMany).toHaveBeenCalledWith(otherSessions);
    const identity = { userId: "owner", providerId: "github", accountId: "1" };
    await expect(wasSignInMethodRemoved(identity)).resolves.toBe(true);
    await expect(wasSignInMethodRemoved({ ...identity, accountId: "2" })).resolves.toBe(false);
    await expect(wasSignInMethodRemoved({ ...identity, userId: "other" })).resolves.toBe(false);
  });

  it("ends the other sessions when a passkey is removed", async () => {
    await expect(deletePasskey({ id: "key" })).rejects.toThrow("redirect:");
    expect(db.passkey.delete).toHaveBeenCalledOnce();
    expect(db.session.deleteMany).toHaveBeenCalledWith(otherSessions);
  });

  it("does not remove a passkey for an old session", async () => {
    signedInAt = new Date(Date.now() - 25 * 60 * 60_000);
    await expect(deletePasskey({ id: "key" })).resolves.toEqual({
      success: false,
      message: "account:security.signInAgain",
    });
    expect(db.passkey.delete).not.toHaveBeenCalled();
    expect(db.session.deleteMany).not.toHaveBeenCalled();
  });
});
