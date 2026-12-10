import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  MAX_AI_VIDEO_FRAME_UPLOAD_BYTES,
  MAX_TRANSLATION_CHARACTERS,
  translationCharacterCount,
} from "@beutl/api";
import { fileFingerprint } from "../../apps/web/src/lib/ai-screen";
import {
  preparedImageEditSourceWithinLimit,
  rawImageEditSourceExceedsLimit,
} from "../../apps/web/src/lib/ai-image-edit-limits";

// The formatter decides where these files break lines, so the checks below
// compare code with its whitespace removed.
const compact = (code: string) => code.replace(/\s+/g, "");

const translateFormSource = compact(
  readFileSync(
    new URL(
      "../../apps/web/src/app/[lang]/(dashboard)/dashboard/ai/translate-form.tsx",
      import.meta.url,
    ),
    "utf8",
  ),
);
const videoFormSource = compact(
  readFileSync(
    new URL(
      "../../apps/web/src/app/[lang]/(dashboard)/dashboard/ai/video-form.tsx",
      import.meta.url,
    ),
    "utf8",
  ),
);
const imageEditFormSource = compact(
  readFileSync(
    new URL(
      "../../apps/web/src/app/[lang]/(dashboard)/dashboard/ai/image-edit-form.tsx",
      import.meta.url,
    ),
    "utf8",
  ),
);
const imageGenerateFormSource = compact(
  readFileSync(
    new URL(
      "../../apps/web/src/app/[lang]/(dashboard)/dashboard/ai/image-generate-form.tsx",
      import.meta.url,
    ),
    "utf8",
  ),
);
const transcribeFormSource = compact(
  readFileSync(
    new URL(
      "../../apps/web/src/app/[lang]/(dashboard)/dashboard/ai/transcribe-form.tsx",
      import.meta.url,
    ),
    "utf8",
  ),
);

describe("dashboard AI form input limits", () => {
  it("counts translation segments and glossary text against one shared limit", () => {
    const glossary = { term: "translation" };
    const segments = [{ text: "a".repeat(MAX_TRANSLATION_CHARACTERS - 20) }];

    expect(translationCharacterCount({ segments, style: { glossary } })).toBe(
      MAX_TRANSLATION_CHARACTERS - 5,
    );
    expect(translateFormSource).toContain(compact("translationCharacterCount"));
    expect(translateFormSource).toContain(compact("translationTooLong"));
    expect(translateFormSource).toContain(compact("MAX_TRANSLATION_CHARACTERS"));
    expect(
      translationCharacterCount({
        segments: [{ text: "a".repeat(MAX_TRANSLATION_CHARACTERS - 14) }],
        style: { glossary },
      }),
    ).toBe(MAX_TRANSLATION_CHARACTERS + 1);
  });

  it("does not fingerprint or block on a hidden frame after a model switch", async () => {
    const valid = new File([new Uint8Array(MAX_AI_VIDEO_FRAME_UPLOAD_BYTES)], "valid.png", {
      type: "image/png",
    });
    const oversized = new File(
      [new Uint8Array(MAX_AI_VIDEO_FRAME_UPLOAD_BYTES + 1)],
      "oversized.png",
      { type: "image/png" },
    );

    expect(await fileFingerprint(valid, MAX_AI_VIDEO_FRAME_UPLOAD_BYTES)).not.toBe("");
    expect(await fileFingerprint(oversized, MAX_AI_VIDEO_FRAME_UPLOAD_BYTES)).toBe("");
    // Switching to a model without frame support makes both sent values null;
    // the form must use those effective values, not the stale picker state.
    expect(videoFormSource).toContain(
      compact("const sentFirstFrame = options.firstFrame ? firstFrame : null;"),
    );
    expect(videoFormSource).toContain(compact("const sentLastFrame ="));
    expect(videoFormSource).toContain(compact("() => [sentFirstFrame, sentLastFrame].filter"));
    expect(videoFormSource).toContain(compact("[sentFirstFrame, sentLastFrame].some("));
    expect(videoFormSource.indexOf(compact("const sentFirstFrame"))).toBeLessThan(
      videoFormSource.indexOf(compact("const frames = useMemo")),
    );
    expect(videoFormSource).toContain(
      compact('const signature = oversizedFrame || invalidReferenceDuration ? "" :'),
    );
    expect(videoFormSource).toContain(
      compact("busy: isPending || readingFrames || readingReferences || oversizedFrame"),
    );
    // Reference pictures are the frames' alternative, so they are held to the
    // same rule: only what is actually sent is fingerprinted, and a model that
    // does not condition on them sends none.
    expect(videoFormSource).toContain(
      compact("options.referenceToVideo && sentFirstFrame === null"),
    );
    expect(videoFormSource).toContain(compact("references: sentReferences,"));
    expect(videoFormSource).toContain(compact("composedPromptTooLong || oversizedFrame"));
    expect(videoFormSource).toContain(compact("oversizedFrame ||"));
  });

  it("fails closed for oversized image-edit sources before naming or dispatch", () => {
    expect(imageEditFormSource).toContain(compact("const sourceTooLarge ="));
    expect(imageEditFormSource).toContain(compact('sourceTooLarge ? "" : requestSignature'));
    expect(imageEditFormSource).toContain(
      compact("blocksSubmit(blocked, holdsName) || sourceTooLarge"),
    );
    expect(imageEditFormSource).toContain(compact("readingSource || sourceTooLarge"));
    expect(imageEditFormSource).toContain(compact("preparedImageEditSourceWithinLimit"));
  });

  it("fails closed when one generation reference exceeds its file limit", () => {
    expect(imageGenerateFormSource).toContain(compact("const referenceTooLarge ="));
    expect(imageGenerateFormSource).toContain(compact("file.size > MAX_AI_IMAGE_UPLOAD_BYTES"));
    expect(imageGenerateFormSource).toContain(
      compact("const signature = invalidReferenceSelection"),
    );
    expect(imageGenerateFormSource).toContain(compact("|| referenceTooLarge"));
    expect(imageGenerateFormSource).toContain(compact("referenceImageTooLarge"));
  });

  it("allows an oversized raw source only for outpaint preparation", () => {
    const limit = 5 * 1024 * 1024;
    const oversized = limit + 1;
    expect(rawImageEditSourceExceedsLimit("upscale", oversized, limit)).toBe(true);
    expect(rawImageEditSourceExceedsLimit("outpaint", oversized, limit)).toBe(false);
    expect(preparedImageEditSourceWithinLimit(limit, limit)).toBe(true);
    expect(preparedImageEditSourceWithinLimit(oversized, limit)).toBe(false);
    expect(imageEditFormSource).toContain(compact("rawImageEditSourceExceedsLimit"));
    expect(imageEditFormSource).toContain(compact("preparedImageEditSourceWithinLimit"));
  });

  it("blocks oversized direct transcription audio before naming or dispatch", () => {
    expect(transcribeFormSource).toContain(compact("const audioTooLarge ="));
    expect(transcribeFormSource).toContain(compact("const signature = audioTooLarge"));
    expect(transcribeFormSource).toContain(compact("submitBlocked ||"));
    expect(transcribeFormSource).toContain(
      compact("readingAudio || extracting || audioTooLarge) {"),
    );
    expect(transcribeFormSource).toContain(
      compact(
        "disabled={submitBlocked || isPending || readingAudio || extracting || audioTooLarge}",
      ),
    );
    expect(transcribeFormSource).toContain(compact('? "tooLarge"'));
  });
});
