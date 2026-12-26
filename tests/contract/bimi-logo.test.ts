import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

// 受信側は、このファイルが SVG Tiny PS から外れるとロゴを出さない。サイトの画面には
// 使っていないため、最適化ツールや書き出しで崩れても見た目では気付けない。
// https://bimigroup.org/creating-bimi-svg-logo-files/
const svg = readFileSync(
  new URL("../../apps/web/public/img/bimi-logo.svg", import.meta.url),
  "utf8",
);
const root = /<svg\b[^>]*>/u.exec(svg)?.[0] ?? "";

function rootAttribute(name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`, "u").exec(root)?.[1];
}

describe("BIMI logo", () => {
  it("declares the SVG Tiny PS profile", () => {
    expect(rootAttribute("version")).toBe("1.2");
    expect(rootAttribute("baseProfile")).toBe("tiny-ps");
    expect(rootAttribute("x")).toBeUndefined();
    expect(rootAttribute("y")).toBeUndefined();
    expect(svg).toMatch(/<title>[^<]+<\/title>/u);
  });

  it("is a square of at least 96 pixels on an opaque background", () => {
    const size = rootAttribute("width");

    expect(size).toMatch(/^\d+$/u);
    expect(Number(size)).toBeGreaterThanOrEqual(96);
    expect(rootAttribute("height")).toBe(size);
    expect(rootAttribute("viewBox")).toBe(`0 0 ${size} ${size}`);
    expect(svg).toContain(`<rect width="${size}" height="${size}" fill="#`);
  });

  it("holds only static shapes and stays within 32 KB", () => {
    const elements = new Set([...svg.matchAll(/<([a-z][\w:-]*)/giu)].map((match) => match[1]));

    expect([...elements].toSorted()).toEqual(["desc", "path", "rect", "svg", "title"]);
    expect(svg).not.toMatch(/\s(?:xlink:)?href=|\sstyle=/u);
    expect(Buffer.byteLength(svg)).toBeLessThanOrEqual(32 * 1024);
  });
});
