// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, createElement } from "../../apps/web/node_modules/react";
import { createRoot, type Root } from "../../apps/web/node_modules/react-dom/client";
import { SidebarProvider } from "@beutl/ui/ui/sidebar";

const mocks = vi.hoisted(() => ({ pathname: "/ja/dashboard" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@beutl/ui/i18n-client", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
import { DashboardSidebar } from "../../apps/web/src/components/dashboard/dashboard-sidebar";

const DEVELOPER = "/ja/dashboard/developer";

describe("dashboard sidebar", () => {
  let root: Root, container: HTMLDivElement;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  const render = async (pathname: string) => {
    mocks.pathname = pathname;
    await act(() =>
      root.render(
        createElement(
          SidebarProvider,
          null,
          createElement(DashboardSidebar, { lang: "ja", user: { name: "User" } }),
        ),
      ),
    );
    const links = [...container.querySelectorAll<HTMLAnchorElement>("a")];
    return {
      dashboard: links
        .map((link) => link.getAttribute("href")!)
        .filter((href) => href.startsWith("/ja/dashboard")),
      active: links
        .filter((link) => link.dataset.active === "true")
        .map((link) => link.getAttribute("href")),
    };
  };

  it.each([
    ["/dashboard", "/ja/dashboard"],
    ["/ja/dashboard/storage", "/ja/dashboard/storage"],
    ["/ja/dashboard/repositories/id/commits", "/ja/dashboard/repositories"],
    ["/ja/dashboard/account/security", "/ja/dashboard/account/security"],
  ])("offers only the way into the developer console on %s", async (pathname, active) => {
    const links = await render(pathname);
    expect(links.dashboard.filter((href) => href.startsWith(DEVELOPER))).toEqual([DEVELOPER]);
    expect(links.active).toEqual([active]);
  });

  it.each([
    ["/dashboard/developer", DEVELOPER],
    ["/ja/dashboard/developer/projects/Sample", DEVELOPER],
    ["/ja/dashboard/developer/new/project", DEVELOPER],
    ["/ja/dashboard/developer/profile", `${DEVELOPER}/profile`],
    ["/ja/dashboard/developer/api-keys", `${DEVELOPER}/api-keys`],
  ])("shows only developer pages and the way back on %s", async (pathname, active) => {
    const links = await render(pathname);
    expect(links.dashboard).toEqual([
      "/ja/dashboard",
      DEVELOPER,
      `${DEVELOPER}/profile`,
      `${DEVELOPER}/api-keys`,
    ]);
    expect(links.active).toEqual([active]);
  });
});
