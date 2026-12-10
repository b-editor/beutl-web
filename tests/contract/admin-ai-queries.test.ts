import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

const source = readFileSync(
  new URL(
    "../../apps/admin/src/app/[lang]/admin/ai/queries.ts",
    import.meta.url,
  ),
  "utf8",
);

describe("admin AI queries", () => {
  it("checks image models with the rule the Web screens and the API use", () => {
    const start = source.indexOf("export const getUnusableImageModels");
    const end = source.indexOf("export const getAiModelCatalog", start);
    const query = source.slice(start, end);

    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    // What each operation asks of a model, transparent output for background
    // removal included, is covered in ai-image-model-capabilities.test.ts.
    expect(query).toMatch(
      /isImageModelUsableFor\(\s*imageCapabilityOf\(capabilities, model\),\s*operation\b/,
    );
  });
});
