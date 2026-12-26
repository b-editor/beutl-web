import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vite-plus/test";

// 受信側は、このファイルが SVG Tiny PS から外れるとロゴを出さない。サイトの画面には
// 使っていないため、最適化ツールや書き出しで崩れても見た目では気付けない。
// https://bimigroup.org/creating-bimi-svg-logo-files/
const svg = readFileSync(
  new URL("../../apps/web/public/img/bimi-logo.svg", import.meta.url),
  "utf8",
);
const { DOMParser } = new Window();
const logo = new DOMParser().parseFromString(svg, "image/svg+xml");
const root = logo.documentElement;

describe("BIMI logo", () => {
  it("declares the SVG Tiny PS profile", () => {
    expect(root.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(root.getAttribute("version")).toBe("1.2");
    expect(root.getAttribute("baseProfile")).toBe("tiny-ps");
    expect(root.hasAttribute("x")).toBe(false);
    expect(root.hasAttribute("y")).toBe(false);
    expect(root.querySelector("title")?.textContent).toBeTruthy();
  });

  it("is a square of at least 96 pixels on an opaque background", () => {
    const size = root.getAttribute("width");
    const background = root.querySelector("rect");

    expect(Number(size)).toBeGreaterThanOrEqual(96);
    expect(root.getAttribute("height")).toBe(size);
    expect(root.getAttribute("viewBox")).toBe(`0 0 ${size} ${size}`);
    expect(background?.getAttribute("width")).toBe(size);
    expect(background?.getAttribute("height")).toBe(size);
    expect(background?.getAttribute("fill")).toMatch(/^#[0-9a-f]{6}$/iu);
  });

  it("holds only static shapes and stays within 32 KB", () => {
    // タグの閉じ忘れなどで XML として壊れると、ここに parsererror が混ざる。
    const elements = new Set([...logo.querySelectorAll("*")].map((element) => element.tagName));

    expect([...elements].toSorted()).toEqual(["desc", "path", "rect", "svg", "title"]);
    expect(svg).not.toMatch(/\s(?:xlink:)?href=|\sstyle=/u);
    expect(Buffer.byteLength(svg)).toBeLessThanOrEqual(32 * 1024);
  });
});
