// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, createElement } from "../../apps/web/node_modules/react";
import { createRoot, type Root } from "../../apps/web/node_modules/react-dom/client";

const mocks = vi.hoisted(() => ({
  social: vi.fn(),
  passkey: vi.fn(),
  push: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: { signIn: { social: mocks.social, passkey: mocks.passkey } },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@beutl/ui/i18n-client", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@beutl/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("../../apps/web/src/app/[lang]/(auth-flow)/account/sign-in/actions", () => ({
  signInWithEmailAction: async () => ({}),
}));
vi.mock("../../apps/web/src/app/[lang]/(auth-flow)/account/sign-up/actions", () => ({
  signUpWithEmailAction: async () => ({}),
}));

import SignInForm from "../../apps/web/src/app/[lang]/(auth-flow)/account/sign-in/form";
import SignUpForm from "../../apps/web/src/app/[lang]/(auth-flow)/account/sign-up/form";

describe("sign-in redirect interactions", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.social.mockResolvedValue({});
    mocks.passkey.mockResolvedValue({});
    // Conditional UI は既定では無効にし、対象テストで明示的に有効化する。
    vi.stubGlobal("PublicKeyCredential", {
      isConditionalMediationAvailable: vi.fn().mockResolvedValue(false),
    });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  for (const lang of ["ja", "en"]) {
    const returnTargets = [
      { name: "no return URL", returnUrl: undefined, destination: `/${lang}/dashboard` },
      {
        name: "unsafe return URL",
        returnUrl: "https://evil.example/",
        destination: `/${lang}/dashboard`,
      },
      {
        name: "explicit return URL",
        returnUrl: `/${lang}/dashboard/account/profile`,
        destination: `/${lang}/dashboard/account/profile`,
      },
    ];

    for (const [index, provider] of ["google", "github", "passkey"].entries()) {
      it.each(returnTargets)(
        `${provider} (${lang}) honors $name`,
        async ({ returnUrl, destination }) => {
          await act(() =>
            root.render(createElement(SignInForm, { lang, returnUrl, legalLinks: null })),
          );
          const button =
            container.querySelectorAll<HTMLButtonElement>('button[type="button"]')[index];
          await act(() => button.click());

          if (provider === "passkey") {
            expect(mocks.passkey).toHaveBeenCalledOnce();
            expect(mocks.push).toHaveBeenCalledWith(destination);
          } else {
            expect(mocks.social).toHaveBeenCalledWith({ provider, callbackURL: destination });
          }
        },
      );
    }
  }

  const flushAsyncEffects = async () => {
    for (let i = 0; i < 5; i++) {
      await act(async () => {});
    }
  };

  const stubConditionalMediationAvailable = () => {
    vi.stubGlobal("PublicKeyCredential", {
      isConditionalMediationAvailable: vi.fn().mockResolvedValue(true),
    });
  };

  it("sign-in email field opts into passkey autofill without preloading when unavailable", async () => {
    await act(() => root.render(createElement(SignInForm, { lang: "en", legalLinks: null })));
    await flushAsyncEffects();

    const input = container.querySelector<HTMLInputElement>('input[name="email"]');
    expect(input?.getAttribute("type")).toBe("email");
    expect(input?.getAttribute("autocomplete")).toBe("username webauthn");
    expect(mocks.passkey).not.toHaveBeenCalled();
  });

  it("preloads passkeys for conditional UI and redirects on autofill success", async () => {
    stubConditionalMediationAvailable();
    await act(() => root.render(createElement(SignInForm, { lang: "en", legalLinks: null })));
    await flushAsyncEffects();

    expect(mocks.passkey).toHaveBeenCalledWith({ autoFill: true });
    expect(mocks.push).toHaveBeenCalledWith("/en/dashboard");
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("silently ignores a cancelled conditional UI preload", async () => {
    stubConditionalMediationAvailable();
    mocks.passkey.mockResolvedValue({ error: { message: "cancelled" } });
    await act(() => root.render(createElement(SignInForm, { lang: "en", legalLinks: null })));
    await flushAsyncEffects();

    expect(mocks.passkey).toHaveBeenCalledWith({ autoFill: true });
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("does not start the conditional UI preload if manual sign-in starts while checking availability", async () => {
    let resolveAvailable: (available: boolean) => void = () => {};
    const availability = new Promise<boolean>((resolve) => {
      resolveAvailable = resolve;
    });
    vi.stubGlobal("PublicKeyCredential", {
      isConditionalMediationAvailable: vi.fn().mockReturnValue(availability),
    });
    await act(() => root.render(createElement(SignInForm, { lang: "en", legalLinks: null })));

    const passkeyButton = container.querySelectorAll<HTMLButtonElement>('button[type="button"]')[2];
    await act(() => passkeyButton.click());
    resolveAvailable(true);
    await flushAsyncEffects();

    expect(mocks.passkey).toHaveBeenCalledTimes(1);
    expect(mocks.passkey).not.toHaveBeenCalledWith({ autoFill: true });
    expect(mocks.push).toHaveBeenCalledWith("/en/dashboard");
  });

  it("sign-up email field uses email autocomplete without the webauthn token", async () => {
    await act(() => root.render(createElement(SignUpForm, { lang: "en", legalLinks: null })));

    const input = container.querySelector<HTMLInputElement>('input[name="email"]');
    expect(input?.getAttribute("type")).toBe("email");
    expect(input?.getAttribute("autocomplete")).toBe("email");
  });
});
