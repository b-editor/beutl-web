import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { renderToReadableStream } from "../../apps/web/node_modules/react-dom/server";

const mocks = vi.hoisted(() => ({ deleteUser: vi.fn(), getSession: vi.fn(), signOut: vi.fn() }));
vi.mock("@/lib/account-deletion", () => ({ deleteUser: mocks.deleteUser }));
vi.mock("@/lib/better-auth", () => ({
  getAuth: async () => ({ api: { getSession: mocks.getSession, signOut: mocks.signOut } }),
}));
vi.mock("@beutl/i18n", () => ({ getTranslation: async () => ({ t: (key: string) => key }) }));
vi.mock("@beutl/next/language", () => ({ getLanguage: async () => "en" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect: ${url}`);
  },
}));

import { confirmAccountDeletion } from "../../apps/web/src/app/[lang]/(auth-flow)/dashboard/account/personal-data/handle/actions";
import Page from "../../apps/web/src/app/[lang]/(auth-flow)/dashboard/account/personal-data/handle/page";

const link = { token: "mailed-token", identifier: "owner@example.com" };

const open = (searchParams: Record<string, string>) =>
  Page({
    params: Promise.resolve({ lang: "en" }),
    searchParams: Promise.resolve(searchParams),
  } as React.ComponentProps<typeof Page>);

const confirm = () => {
  const form = new FormData();
  for (const [name, value] of Object.entries(link)) form.set(name, value);
  return confirmAccountDeletion(form);
};

describe("account deletion link", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getSession.mockResolvedValue({ user: { id: "owner" } });
  });

  it("only asks for confirmation when it is opened", async () => {
    const html = await new Response(await renderToReadableStream(await open(link))).text();

    expect(html).toContain('name="token" value="mailed-token"');
    expect(html).toContain('name="identifier" value="owner@example.com"');
    expect(html).toContain("account:data.deleteAccount");
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("goes home when the link is incomplete", async () => {
    await expect(open({ token: link.token })).rejects.toThrow("redirect: /en");
  });

  it("deletes the account and then signs out when the button is pressed", async () => {
    await expect(confirm()).rejects.toThrow("redirect: /en");

    expect(mocks.deleteUser).toHaveBeenCalledExactlyOnceWith(link.token, link.identifier);
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(mocks.deleteUser.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.signOut.mock.invocationCallOrder[0],
    );
  });

  it("works on a device that is not signed in", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(confirm()).rejects.toThrow("redirect: /en");

    expect(mocks.deleteUser).toHaveBeenCalledOnce();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("keeps the session when the deletion fails", async () => {
    mocks.deleteUser.mockRejectedValue(new Error("Token has expired"));

    await expect(confirm()).rejects.toThrow("Token has expired");

    expect(mocks.signOut).not.toHaveBeenCalled();
  });
});
