// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, createElement, type ReactNode } from "../../apps/web/node_modules/react";
import { createRoot, type Root } from "../../apps/web/node_modules/react-dom/client";

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  addPasskey: vi.fn(),
  issue: vi.fn(),
  toast: vi.fn(),
  createKey: vi.fn(),
  passkeys: vi.fn(),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { passkey: mocks.signIn },
    passkey: { addPasskey: mocks.addPasskey },
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_isUnrecognizedActionError: () => false,
}));
vi.mock("@beutl/ui/i18n-client", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@beutl/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/actions", () => ({}));
vi.mock("../../apps/web/src/app/[lang]/(auth-flow)/account/native-auth/handler/actions", () => ({
  issueNativeAuthCodeAction: mocks.issue,
}));
vi.mock(
  "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/api-key-actions",
  () => ({
    retrieveRepositoryApiKeys: async () => ({ success: true, data: { keys: [] } }),
    createApiKey: mocks.createKey,
    revokeApiKey: vi.fn(),
  }),
);
vi.mock("../../apps/web/src/app/[lang]/(dashboard)/dashboard/repositories/actions", () => ({
  retrieveRepositories: async () => ({ success: true, data: [] }),
}));
vi.mock("@/lib/auth-guard", () => ({ authOrSignIn: async () => ({ user: { id: "owner" } }) }));
vi.mock("@beutl/db", () => ({ getPasskeysByUserId: mocks.passkeys }));

import { Form } from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/components";
import { NativeAuthConsentForm } from "../../apps/web/src/app/[lang]/(auth-flow)/account/native-auth/handler/components";
import RepositoriesPage from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/repositories/page";
import { RepositoryConnectionDialog } from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/repositories/repository-connection-dialog";
import { confirmWithPasskey } from "../../apps/web/src/lib/passkey-confirmation";

const signedInAs = (id: string) => ({ data: { user: { id } }, error: null });

describe("passkey confirmation", () => {
  let root: Root;
  let container: HTMLDivElement;
  const render = (node: ReactNode) => act(() => root.render(node));

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(location, "reload").mockImplementation(() => {});
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ["the same account", async () => signedInAs("owner"), true],
    ["another account", async () => signedInAs("other"), false],
    ["a refused passkey", async () => ({ data: null, error: { message: "refused" } }), false],
    ["a cancelled prompt", async () => Promise.reject(new Error("cancelled")), false],
  ])("accepts only a passkey of the account: %s", async (used, answer, confirmed) => {
    mocks.signIn.mockImplementation(answer);
    await expect(confirmWithPasskey("owner")).resolves.toBe(confirmed);
    // The browser now has the session of the other account, so the page must show that one.
    expect(location.reload).toHaveBeenCalledTimes(used === "another account" ? 1 : 0);
  });

  const clickAddPasskey = () =>
    act(async () => {
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent?.includes("account:security.passkey"))!
        .click();
    });
  const required = { error: { code: "PASSKEY_VERIFICATION_REQUIRED", message: "Confirm" } };

  it("confirms with an existing passkey, then adds the new one", async () => {
    mocks.addPasskey.mockResolvedValueOnce(required).mockResolvedValueOnce({ data: {} });
    mocks.signIn.mockResolvedValue(signedInAs("owner"));
    await render(createElement(Form, { lang: "en", passkeyUserId: "owner" }));
    await clickAddPasskey();
    expect(mocks.signIn).toHaveBeenCalledOnce();
    expect(mocks.addPasskey).toHaveBeenCalledTimes(2);
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "success" }),
    );
  });

  it("adds nothing when the confirmation is cancelled", async () => {
    mocks.addPasskey.mockResolvedValue(required);
    mocks.signIn.mockRejectedValue(new Error("cancelled"));
    await render(createElement(Form, { lang: "en", passkeyUserId: "owner" }));
    await clickAddPasskey();
    expect(mocks.addPasskey).toHaveBeenCalledOnce();
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ variant: "destructive" }),
    );
  });

  it.each([
    ["without passkeys", false, "owner", 1],
    ["with a confirmed passkey", true, "owner", 1],
    ["with the passkey of another account", true, "other", 0],
  ])("issues a desktop sign-in %s", async (_, hasPasskeys, signedIn, issued) => {
    mocks.signIn.mockResolvedValue(signedInAs(signedIn));
    mocks.issue.mockResolvedValue({ status: "failed" });
    await render(
      createElement(NativeAuthConsentForm, {
        identifier: "auth-id",
        userId: "owner",
        hasPasskeys,
        submitLabel: "continue",
        failureText: "failed",
      }),
    );
    await act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mocks.signIn).toHaveBeenCalledTimes(hasPasskeys ? 1 : 0);
    expect(mocks.issue).toHaveBeenCalledTimes(issued);
    expect(container.textContent).toContain("failed");
  });

  it.each([
    ["without passkeys", undefined, "owner", 0, 1],
    ["with a confirmed passkey", "owner", "owner", 1, 1],
    ["with the passkey of another account", "owner", "other", 1, 0],
    ["when the prompt is cancelled", "owner", undefined, 1, 0],
  ])("creates a repository key %s", async (_, passkeyUserId, signedIn, prompts, created) => {
    if (signedIn) mocks.signIn.mockResolvedValue(signedInAs(signedIn));
    else mocks.signIn.mockRejectedValue(new Error("cancelled"));
    mocks.createKey.mockImplementation(async () => {
      // The server only accepts a key after the confirmation.
      expect(mocks.signIn).toHaveBeenCalledTimes(prompts);
      return {
        success: true,
        data: {
          secret: "bgt_fixture_only",
          key: {
            kind: "repository",
            id: "key",
            name: "CI",
            hint: "only",
            scope: "read",
            repositoryId: "repo",
            repositoryName: "Project",
            createdAt: "2026-12-28T00:00:00Z",
            lastUsedAt: null,
          },
        },
      };
    });
    await render(
      createElement(RepositoryConnectionDialog, {
        repository: { id: "repo", name: "Project", url: "https://git.example/repo.git" } as never,
        lang: "en",
        passkeyUserId,
        onClose: vi.fn(),
      }),
    );
    const name = document.querySelector<HTMLInputElement>("#repository-token-name")!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "CI");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      name.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mocks.signIn).toHaveBeenCalledTimes(prompts);
    expect(mocks.createKey).toHaveBeenCalledTimes(created);
    expect(document.querySelector<HTMLInputElement>("#repository-token")?.value).toBe(
      created ? "bgt_fixture_only" : undefined,
    );
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      created ? undefined : "account:apiKeys.errors.requestFailed",
    );
  });

  it.each([true, false])("tells the repositories page about passkeys: %s", async (hasPasskeys) => {
    mocks.passkeys.mockResolvedValue(hasPasskeys ? [{ id: "passkey" }] : []);
    const page = await RepositoriesPage({
      params: Promise.resolve({ lang: "en" }),
      searchParams: Promise.resolve({}),
    });
    expect(mocks.passkeys).toHaveBeenCalledExactlyOnceWith({ userId: "owner" });
    expect(page.props).toMatchObject({ userId: "owner", hasPasskeys });
  });
});
