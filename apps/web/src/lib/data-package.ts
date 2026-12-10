import "server-only";
import { createHash } from "node:crypto";
import {
  buildNuspec,
  createNupkgStream,
  blobStream,
  fullNugetVersion,
  MATERIAL_TAG,
  normalizeNugetVersion,
  rewriteTemplateReferences,
  sanitizePayloadPath,
  TEMPLATE_TAG,
} from "@beutl/core";
import type { NupkgStreamFile } from "@beutl/core";
import type { StorageUploadFile } from "@beutl/api/storage/files";
import { parseNuspec } from "@beutl/api/nuget/archive";
import type { ReleaseNugetData } from "@beutl/db";
import type { Translator } from "@beutl/i18n";

const MATERIAL_EXTENSIONS = [
  ".bmp",
  ".gif",
  ".ico",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".wbmp",
  ".avif",
  ".heif",
  ".wav",
  ".mp3",
  ".ogg",
  ".oga",
  ".flac",
  ".aac",
  ".m4a",
  ".opus",
  ".mp4",
  ".mov",
  ".mkv",
  ".avi",
  ".webm",
  ".m4v",
  ".wmv",
  ".mpg",
  ".mpeg",
  ".ttf",
  ".ttc",
  ".otf",
];

function extensionOf(name: string): string {
  return `.${name.split(".").pop()?.toLowerCase() ?? ""}`;
}

/**
 * Builds the nupkg a data-package release ships from the selected files, and the
 * reserved tags the package must carry. The kind follows the files: media files
 * land under `materials/`, JSON files under `templates/`, and a package carrying
 * both is tagged with both markers. Template JSONs get their `file://` references
 * to bundled materials rewritten to URIs relative to the template file.
 */
export async function buildDataPackageNupkgFile({
  files,
  id,
  version,
  title,
  description,
  username,
  t,
}: {
  files: File[];
  id: string;
  version: string;
  title: string;
  description: string;
  username: string;
  t: Translator;
}): Promise<
  | { ok: true; file: StorageUploadFile; tags: string[]; nuget: ReleaseNugetData }
  | { ok: false; message: string }
> {
  const materialFiles: File[] = [];
  const templateFiles: File[] = [];
  for (const file of files) {
    const ext = extensionOf(file.name);
    if (MATERIAL_EXTENSIONS.includes(ext)) {
      materialFiles.push(file);
    } else if (ext === ".json") {
      templateFiles.push(file);
    } else {
      return {
        ok: false,
        message: t("developer:upload.invalidFile", { name: file.name }),
      };
    }
  }
  if (materialFiles.length === 0 && templateFiles.length === 0) {
    return { ok: false, message: t("developer:upload.noFiles") };
  }

  // Two names differing only in case collide on a case-insensitive filesystem when the
  // package is installed, and among materials they also make a template reference — which
  // matches by name, case-insensitively — resolve to either file.
  for (const group of [materialFiles, templateFiles]) {
    const seen = new Set<string>();
    for (const file of group) {
      const key = file.name.toLowerCase();
      if (seen.has(key)) {
        return {
          ok: false,
          message: t("developer:upload.ambiguousFileName", { name: file.name }),
        };
      }
      seen.add(key);
    }
  }

  const tags =
    materialFiles.length > 0 && templateFiles.length > 0
      ? [MATERIAL_TAG, TEMPLATE_TAG]
      : materialFiles.length > 0
        ? [MATERIAL_TAG]
        : [TEMPLATE_TAG];

  // buildNupkg stores each entry at its sanitized path, so reference rewriting has to
  // work from the same value — a name holding a backslash lands in a subdirectory the
  // unsanitized path does not describe.
  let materialEntries: { packagePath: string; basename: string }[];
  try {
    materialEntries = materialFiles.map((m) => ({
      packagePath: sanitizePayloadPath(`materials/${m.name}`),
      basename: m.name,
    }));
  } catch {
    // sanitizePayloadPath rejects names a package cannot carry.
    return { ok: false, message: t("developer:upload.invalidFileName") };
  }

  const nupkgFiles: NupkgStreamFile[] = [];
  for (const [index, file] of materialFiles.entries()) {
    nupkgFiles.push({
      path: materialEntries[index].packagePath,
      stream: () => blobStream(file),
    });
  }
  for (const file of templateFiles) {
    let packagePath: string;
    let rewritten: string;
    try {
      packagePath = sanitizePayloadPath(`templates/${file.name}`);
      // A non-fatal decoder would replace malformed bytes with U+FFFD and package the
      // altered text, so bad input is rejected instead of silently rewritten.
      const json = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      rewritten = rewriteTemplateReferences(json, packagePath, materialEntries, id);
    } catch {
      // The name or contents cannot be packaged; the user is told which file.
      return {
        ok: false,
        message: t("developer:upload.invalidFile", { name: file.name }),
      };
    }
    const bytes = new TextEncoder().encode(rewritten);
    nupkgFiles.push({
      path: packagePath,
      stream: () =>
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
    });
  }

  // A release starts with an empty description, which NuGet requires; catching it here
  // keeps the message about the description rather than the file names.
  if (description.trim() === "") {
    return { ok: false, message: t("developer:upload.descriptionRequired") };
  }

  let manifestVersion: string;
  try {
    manifestVersion = fullNugetVersion(version);
  } catch {
    // Invalid version input uses the same validation response as the archive builder.
    return { ok: false, message: t("developer:upload.invalidFileName") };
  }
  const metadata = { id, version: manifestVersion, title, description, tags, authors: username };
  const stream = () => createNupkgStream(metadata, nupkgFiles);
  // Count a streamed first pass to reserve the exact stored size before upload.
  // Subsequent passes reuse immutable inputs and deterministic ZIP metadata.
  let size = 0;
  const hash = createHash("sha256");
  let archive: ReadableStream<Uint8Array>;
  try {
    archive = stream();
  } catch {
    // NuGet metadata and entry-path validation failures are reported as invalid input.
    return { ok: false, message: t("developer:upload.invalidFileName") };
  }
  const reader = archive.getReader();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      hash.update(next.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return {
    ok: true,
    file: {
      name: `${id}.${normalizeNugetVersion(manifestVersion)}.nupkg`,
      type: "application/octet-stream",
      size,
      stream,
      sha256: hash.digest("hex"),
    },
    tags,
    nuget: {
      nuspec: buildNuspec({ ...metadata, files: [] }),
      metadata: parseNuspec(buildNuspec({ ...metadata, files: [] })),
      readme: null,
    },
  };
}
