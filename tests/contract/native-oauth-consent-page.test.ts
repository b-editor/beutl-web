import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { renderToReadableStream } from "../../apps/web/node_modules/react-dom/server";

const staticMarkup = async (source: unknown): Promise<string> => {
  const stream = await renderToReadableStream(source);
  return await new Response(stream as ReadableStream<Uint8Array>).text();
};

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@beutl/i18n", () => ({
  getTranslation: async () => ({ t: (key: string) => key }),
}));
vi.mock("@beutl/db", () => ({
  getDb: async () => ({ passkey: { count: async () => 0 } }),
}));
vi.mock("@/lib/better-auth", () => ({
  getAuth: async () => ({
    $context: Promise.resolve({ secret: "test-secret" }),
    api: {
      getSession: async () => ({
        user: { id: "owner", name: "Me", email: "me@example.com", image: null },
      }),
    },
  }),
}));
vi.mock("@/lib/native-oauth", () => ({ readNativeOAuthQuery: mocks.query }));
vi.mock("../../apps/web/src/app/[lang]/(auth-flow)/account/native-auth/handler/oauth-form", () => ({
  OAuthConsentForm: () => "oauth-consent-form",
}));
vi.mock("@/components/auth/auth-logo", () => ({ AuthLogo: () => "auth-logo" }));
vi.mock("@/components/auth/legal-links", () => ({ AuthLegalLinks: () => "legal-links" }));

import { OAuthConsentPage } from "../../apps/web/src/app/[lang]/(auth-flow)/account/native-auth/handler/oauth-page";

describe("native OAuth consent page application client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["beutl-desktop", "Beutl Desktop", "monitor"],
    ["beutl-mobile", "Beutl Mobile", "smartphone"],
  ])("names the %s client and shows its device icon", async (clientId, name, icon) => {
    mocks.query.mockResolvedValueOnce({
      name: "Test device",
      params: new URLSearchParams(),
      clientId,
    });
    const html = await staticMarkup(await OAuthConsentPage({ oauthQuery: "signed", lang: "en" }));
    expect(html).toContain(name);
    expect(html).not.toContain(name === "Beutl Mobile" ? "Beutl Desktop" : "Beutl Mobile");
    expect(html).toContain(`lucide-${icon}`);
  });

  it("does not render an unknown native client", async () => {
    mocks.query.mockResolvedValueOnce(null);
    const html = await staticMarkup(await OAuthConsentPage({ oauthQuery: "bad", lang: "en" }));
    expect(html).toContain("auth:nativeAuth.linkExpired");
    expect(html).not.toContain("oauth-consent-form");
  });
});
