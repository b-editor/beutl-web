// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, createElement } from "../../apps/web/node_modules/react";
import { createRoot, type Root } from "../../apps/web/node_modules/react-dom/client";

vi.mock("@beutl/ui/i18n-client", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock(
  "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/device-actions",
  () => ({ disconnectDevice: vi.fn(async () => ({ success: true })) }),
);

import { ConnectedDevices } from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/account/security/devices";

describe("connected native devices", () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("labels desktop and mobile native clients with their own names and icons", async () => {
    await act(() =>
      root.render(
        createElement(ConnectedDevices, {
          lang: "en",
          initialDevices: [
            {
              id: "desktop",
              name: "Studio Mac",
              clientId: "beutl-desktop",
              createdAt: "2026-12-11T00:00:00Z",
            },
            {
              id: "mobile",
              name: "iPhone 17",
              clientId: "beutl-mobile",
              createdAt: "2026-12-12T00:00:00Z",
            },
          ],
        }),
      ),
    );
    const text = container.textContent ?? "";
    expect(text).toContain("Studio Mac");
    expect(text).toContain("Beutl Desktop");
    expect(text).toContain("iPhone 17");
    expect(text).toContain("Beutl Mobile");
    expect(container.querySelector(".lucide-monitor")).not.toBeNull();
    expect(container.querySelector(".lucide-smartphone")).not.toBeNull();
  });
});
