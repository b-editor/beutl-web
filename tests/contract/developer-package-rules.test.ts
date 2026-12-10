import { describe, expect, it } from "vite-plus/test";
import {
  isValidNuGetVersionRange,
  isValidPackageName,
  isValidReleaseTargetVersion,
} from "@beutl/core";

// The rules the developer dashboard and the owner API share. Any signed-in user can send them input, so each answers
// in time linear in its length: the patterns they replaced took seconds to minutes on short crafted strings.

describe("package IDs", () => {
  it.each([
    ["Beutl.Extensions.SlideShapes", true],
    ["my_package", true],
    ["a__b", true],
    ["_ab", true],
    ["a-b.c_d", true],
    ["ab", false],
    ["a".repeat(51), false],
    ["a..b", false],
    ["a.-b", false],
    ["ab.", false],
    [".ab", false],
    ["a b", false],
    ["ab!", false],
  ])("%s is valid: %s", (name, valid) => {
    expect(isValidPackageName(name)).toBe(valid);
  });

  it("refuses a run of underscores before an invalid character at once", () => {
    // 49 characters, within the length limit.
    const name = "a" + "_".repeat(47) + "!";
    const start = performance.now();
    const valid = isValidPackageName(name);
    expect(performance.now() - start).toBeLessThan(50);
    expect(valid).toBe(false);
  });
});

describe("version ranges", () => {
  it.each([
    ["[1.0.0, 2.0.0)", true],
    ["(1.0.0,)", true],
    ["[1.0.0-preview.10, )", true],
    ["( , 2.0.0]", true],
    ["1.0.0, 2.0.0", true],
    [" [ 1.0.0 , 2.0.0 ] ", true],
    ["[1.0.0]", false],
    ["[1.0,2.0]", false],
    ["[1.0.0,2.0.0]]", false],
    ["((1.0.0,2.0.0)", false],
    ["[1.0.0,,2.0.0]", false],
    ["[1.0.0 2.0.0, 3.0.0)", false],
  ])("%s is valid: %s", (range, valid) => {
    expect(isValidNuGetVersionRange(range)).toBe(valid);
  });

  it("refuses a long run of spaces without a comma at once", () => {
    const range = "(" + " ".repeat(4096) + "a";
    const start = performance.now();
    const valid = isValidReleaseTargetVersion(range);
    expect(performance.now() - start).toBeLessThan(50);
    expect(valid).toBe(false);
  });
});
