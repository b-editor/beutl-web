// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, createElement, type ReactNode } from "../../apps/web/node_modules/react";
import { createRoot, type Root } from "../../apps/web/node_modules/react-dom/client";

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  addPasskey: vi.fn(),
  issue: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { passkey: mocks.signIn },
    passkey: { addPasskey: mocks.addPasskey },
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@beutl/ui/i18n-client", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@beutl/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/actions", () => ({}));
vi.mock("../../apps/web/src/app/[lang]/(auth-flow)/account/native-auth/handler/actions", () => ({
  issueNativeAuthCodeAction: mocks.issue,
}));

import { Form } from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/components";
import { NativeAuthConsentForm } from "../../apps/web/src/app/[lang]/(auth-flow)/account/native-auth/handler/components";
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
});
