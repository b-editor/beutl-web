import { boundedBody, MAX_PACKAGE_IMAGE_BYTES, RequestBodyLimitExceededError } from "@beutl/core";

// A project's icon or screenshot, sent as the request body by the Beutl app (b-editor/beutl-web#394). The dashboard
// only filters its file picker with accept="image/*"; this route reads the bytes and takes the type they declare.

export const PACKAGE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type PackageImageType = (typeof PACKAGE_IMAGE_TYPES)[number];

const EXTENSIONS: Record<PackageImageType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export type PackageImage = {
  bytes: Uint8Array<ArrayBuffer>;
  /** The type the bytes declare, which is what the stored file is served as. */
  type: PackageImageType;
  extension: string;
};

export type PackageImageRead =
  | { kind: "image"; image: PackageImage }
  // The Content-Type header or the bytes are not one of the four image types.
  | { kind: "invalid" }
  | { kind: "tooLarge" };

function isPackageImageType(value: string): value is PackageImageType {
  return (PACKAGE_IMAGE_TYPES as readonly string[]).includes(value);
}

function startsWith(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  return expected.every((byte, index) => bytes[offset + index] === byte);
}

function hasAsciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
  return startsWith(
    bytes,
    offset,
    [...text].map((character) => character.charCodeAt(0)),
  );
}

/** The image type a file's signature names, or null for anything else. */
export function sniffPackageImageType(bytes: Uint8Array): PackageImageType | null {
  if (startsWith(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, 0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (hasAsciiAt(bytes, 0, "GIF87a") || hasAsciiAt(bytes, 0, "GIF89a")) return "image/gif";
  if (hasAsciiAt(bytes, 0, "RIFF") && hasAsciiAt(bytes, 8, "WEBP")) return "image/webp";
  return null;
}

async function readBounded(
  body: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = boundedBody(body, limit).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(next.value);
      length += next.value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Reads an image body of at most MAX_PACKAGE_IMAGE_BYTES. The header has to name one of the four image types and
 * the bytes have to be one of them, though not necessarily the one named: a PNG sent as image/jpeg is still a PNG.
 * The length is counted while reading, because the Worker drops the declared Content-Length and a client can send
 * none or understate it.
 */
export async function readPackageImage(request: Request): Promise<PackageImageRead> {
  const claimed = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (!claimed || !isPackageImageType(claimed)) {
    await request.body?.cancel();
    return { kind: "invalid" };
  }
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_PACKAGE_IMAGE_BYTES) {
    await request.body?.cancel();
    return { kind: "tooLarge" };
  }
  if (!request.body) return { kind: "invalid" };
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await readBounded(request.body, MAX_PACKAGE_IMAGE_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyLimitExceededError) return { kind: "tooLarge" };
    throw error;
  }
  const type = sniffPackageImageType(bytes);
  return type
    ? { kind: "image", image: { bytes, type, extension: EXTENSIONS[type] } }
    : { kind: "invalid" };
}
