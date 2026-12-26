// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, createElement } from "../../apps/web/node_modules/react";
import { createRoot, type Root } from "../../apps/web/node_modules/react-dom/client";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@beutl/ui/i18n-client", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("motion/react", () => ({ motion: { div: () => null } }));

import FeaturesToc from "../../apps/web/src/components/features-toc";

// The landing page at 1440 px: each section's height, and how far down its heading is.
const SECTIONS: { id: string; listed: boolean; height: number; heading: number }[] = [
  { id: "hero", listed: false, height: 1138, heading: 0 },
  { id: "timeline", listed: true, height: 417, heading: 138 },
  { id: "nodes", listed: true, height: 466, heading: 160 },
  { id: "animation", listed: true, height: 622, heading: 250 },
  { id: "effects", listed: true, height: 367, heading: 102 },
  { id: "shaders", listed: false, height: 478, heading: 180 },
  { id: "agent", listed: true, height: 896, heading: 130 },
  { id: "audio", listed: true, height: 346, heading: 118 },
  { id: "text", listed: false, height: 407, heading: 133 },
  { id: "gpu", listed: false, height: 383, heading: 105 },
  { id: "more", listed: false, height: 634, heading: 80 },
  { id: "extensions", listed: true, height: 483, heading: 120 },
  { id: "download", listed: false, height: 696, heading: 72 },
];
const LISTED = SECTIONS.filter((section) => section.listed).map((section) => section.id);
const PAGE_HEIGHT = SECTIONS.reduce((sum, section) => sum + section.height, 0);
/** scroll-mt-36: where a click on an entry stops the heading. */
const SCROLL_MARGIN = 144;

const topOf = (id: string) =>
  SECTIONS.slice(
    0,
    SECTIONS.findIndex((section) => section.id === id),
  ).reduce((sum, section) => sum + section.height, 0);

describe("landing page navigation", () => {
  let page: HTMLDivElement;
  let root: Root;
  let scrollY: number;
  let frames: FrameRequestCallback[];

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => scrollY);
    vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(PAGE_HEIGHT);
    document.documentElement.style.fontSize = "16px";

    page = document.createElement("div");
    document.body.appendChild(page);
    for (const { id, listed, height, heading: offset } of SECTIONS) {
      const section = document.createElement("section");
      const heading = document.createElement("h2");
      if (listed) {
        heading.id = `features-${id}`;
        heading.className = "features-header";
      }
      section.append(heading);
      section.getBoundingClientRect = () => new DOMRect(0, topOf(id) - scrollY, 1440, height);
      heading.getBoundingClientRect = () => new DOMRect(0, topOf(id) + offset - scrollY, 450, 42);
      page.append(section);
    }

    const container = document.createElement("div");
    page.append(container);
    root = createRoot(container);
    scrollY = 0;
    await act(() => root.render(createElement(FeaturesToc, { lang: "en" })));
  });

  afterEach(async () => {
    await act(() => root.unmount());
    page.remove();
    document.documentElement.removeAttribute("style");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const scrollTo = async (top: number, windowHeight: number) => {
    vi.stubGlobal("innerHeight", windowHeight);
    scrollY = Math.max(0, Math.min(top, PAGE_HEIGHT - windowHeight));
    window.dispatchEvent(new Event("scroll"));
    await act(() => frames.splice(0).forEach((frame) => frame(0)));
  };
  const marked = () =>
    page.querySelector('[aria-current="true"]')?.getAttribute("value")?.replace("features-", "");

  it("marks an entry only while its own section is on screen", async () => {
    for (const { id, listed } of SECTIONS) {
      await scrollTo(topOf(id) - 150, 900);
      expect(marked(), id).toBe(listed ? id : undefined);
    }
  });

  it("drops the hash of a section when the reader leaves it", async () => {
    await scrollTo(topOf("audio") - 150, 900);
    expect(router.replace).toHaveBeenLastCalledWith("#features-audio", { scroll: false });
    await scrollTo(topOf("text") - 150, 900);
    expect(router.replace).toHaveBeenLastCalledWith("", { scroll: false });
  });

  it.each([600, 900, 1300, 2000])("marks the clicked entry, window height %i", async (height) => {
    for (const id of LISTED) {
      const { heading } = SECTIONS.find((section) => section.id === id)!;
      await scrollTo(topOf(id) + heading - SCROLL_MARGIN, height);
      expect(marked(), id).toBe(id);
    }
  });
});
