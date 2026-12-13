import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { transform } from "esbuild";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("hono", () => {
  throw new Error("Shared API services must not load HTTP routers");
});

function source(relativePath: string): string {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), "utf8");
}

function packageJson(relativePath: string): {
  dependencies?: Record<string, string>;
  exports?: Record<string, string>;
} {
  return JSON.parse(source(relativePath));
}

// pnpm reads overrides from pnpm-workspace.yaml, not from package.json.
function workspaceOverrides(): string {
  return source("pnpm-workspace.yaml").match(/^overrides:\n((?:[ \t]+.*\n)+)/mu)?.[1] ?? "";
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const child = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(child);
    return entry.isFile() && /\.[cm]?[jt]sx?$/u.test(entry.name) ? [child] : [];
  });
}

describe("Cloudflare Worker memory footprint", () => {
  it("loads shared API services without constructing HTTP routers", async () => {
    const services = await import("@beutl/api");
    const { prepareImageGeneration } = await import("@beutl/api/ai/image-generation");

    expect(prepareImageGeneration).toBeTypeOf("function");
    expect((await import("@beutl/api/ai/image-editing")).prepareImageEdit).toBeTypeOf("function");
    expect((await import("@beutl/api/ai/translation")).prepareTranslation).toBeTypeOf("function");
    expect((await import("@beutl/api/ai/transcription")).prepareTranscription).toBeTypeOf(
      "function",
    );

    expect(
      services.parseReplayableAiJobInput("image", {
        prompt: "A landscape",
        aspectRatio: "1:1",
      }).success,
    ).toBe(true);
    expect(services.getEntitlements).toBeTypeOf("function");
    expect(services.readBoundedResponseText).toBeTypeOf("function");
  });

  it("keeps the OpenNext R2 registry independent from the API barrel", () => {
    const apiPackage = packageJson("packages/api/package.json");
    const prisma = source("apps/web/src/prisma.ts");
    const provider = source("packages/api/src/ai/r2-provider.ts");

    expect(apiPackage.exports?.["./ai/r2-provider"]).toBe("./src/ai/r2-provider.ts");
    expect(apiPackage.exports?.["./storage/bucket-from-env"]).toBe(
      "./src/storage/bucket-from-env.ts",
    );
    expect(prisma).toContain('import { setR2BucketProvider } from "@beutl/api/ai/r2-provider";');
    expect(prisma).toContain(
      'import { resolveStorageBucket } from "@beutl/api/storage/bucket-from-env";',
    );
    expect(prisma).not.toMatch(/from "@beutl\/api"/u);
    expect(provider).not.toMatch(/^import\s/mu);
  });

  // V8 holds the Worker's source on the heap as UTF-16 when any character is
  // above U+00FF. `check:runtime` checks all emitted server modules after a build.
  it("minifies the Web Worker as ASCII so its comments and strings stay one-byte", () => {
    const viteConfig = source("apps/web/vite.config.ts");
    expect(viteConfig).toMatch(/^\s*minify:\s*true,$/mu);
    expect(viteConfig).toMatch(/^\s*charset:\s*"ascii"/mu);
  });

  it("keeps isomorphic-git within U+00FF once minified", async () => {
    // esbuild escapes strings but keeps regular expression literals as written.
    // patches/isomorphic-git.patch escapes the one U+FFFF they carry.
    const requireApi = createRequire(new URL("../../packages/api/package.json", import.meta.url));
    const root = dirname(requireApi.resolve("isomorphic-git"));
    for (const entry of [
      "index.js",
      "index.cjs",
      "managers/index.js",
      "managers/index.cjs",
      "models/index.js",
      "models/index.cjs",
    ]) {
      const { code } = await transform(readFileSync(join(root, entry), "utf8"), {
        loader: "js",
        minify: true,
      });
      expect(code.match(/[^\x00-\xff]/gu), entry).toBeNull();
    }
  });

  it("uses the Zod release with the lower-memory schema representation", () => {
    for (const path of [
      "apps/web/package.json",
      "packages/api/package.json",
      "packages/i18n/package.json",
    ]) {
      expect(packageJson(path).dependencies?.zod, path).toBe("^4.6.7");
    }
    expect(workspaceOverrides()).toMatch(/^[ \t]+zod: 4\.6\.7$/mu);
    expect(source("pnpm-lock.yaml")).not.toContain("zod@4.3.6");
  });

  it("keeps server API entry points out of browser modules", () => {
    const webSource = new URL("../../apps/web/src", import.meta.url).pathname;
    const clientFiles = sourceFiles(webSource).filter((path) =>
      readFileSync(path, "utf8").startsWith('"use client";'),
    );

    expect(clientFiles.length).toBeGreaterThan(0);
    for (const path of clientFiles) {
      expect(readFileSync(path, "utf8"), path).not.toMatch(
        /from "@beutl\/api(?:\/(?:app|runtime))?"/u,
      );
    }
  });

  it("does not initialize video provider schemas for non-video entitlement reads", () => {
    const entitlements = source("packages/api/src/ai/entitlements.ts");

    expect(entitlements).not.toContain('from "./video-model-capabilities"');
    expect(entitlements).not.toContain('import("./video-model-capabilities")');
  });
});
