import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { renderToStaticMarkup } from "../../apps/admin/node_modules/react-dom/server";

const mocks = vi.hoisted(() => ({ getUserSecurityOverview: vi.fn() }));
vi.mock("@beutl/db", () => ({
  getUserSecurityOverview: mocks.getUserSecurityOverview,
  USER_SECURITY_RELATION_LIMIT: 50,
}));
vi.mock("../../apps/admin/src/app/[lang]/admin/users/[id]/components", async () => {
  const { createElement } = await import("../../apps/admin/node_modules/react");
  return {
    RevokeSessionsButton: ({ disabled }: { disabled: boolean }) =>
      createElement("button", { type: "button", disabled }, "revoke"),
  };
});
import { SecuritySection } from "../../apps/admin/src/app/[lang]/admin/users/[id]/security";

const render = async (isSelf = false) =>
  renderToStaticMarkup(await SecuritySection({ lang: "en", userId: "user-1", isSelf }));

describe("sign-ins and keys of a user in the admin console", () => {
  beforeEach(() => {
    mocks.getUserSecurityOverview.mockResolvedValue({
      accounts: [],
      passkeys: [],
      sessions: [],
      refreshTokenFamilies: [],
      nativeDevices: [
        {
          id: "device-1",
          name: "Studio Mac",
          clientId: "beutl-desktop",
          createdAt: new Date("2026-12-11T00:00:00Z"),
        },
      ],
      nugetTokenCount: 2,
      nugetTrustedPublisherCount: 4,
      gitAccessTokenCount: 3,
    });
  });

  it("shows the devices and keys that keep working without a web session", async () => {
    const markup = await render();
    for (const text of [
      "Studio Mac",
      "Beutl Desktop",
      "NuGet: 2",
      "Trusted Publishing: 4",
      "Git: 3",
    ])
      expect(markup).toContain(text);
  });

  it("offers the revocation whatever is listed, except for the administrator's own account", async () => {
    expect(await render()).toContain('<button type="button">revoke</button>');
    expect(await render(true)).toContain('<button type="button" disabled="">revoke</button>');
  });
});
