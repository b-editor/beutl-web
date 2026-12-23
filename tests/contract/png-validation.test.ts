import { describe, expect, it } from "vite-plus/test";
import { deflateSync } from "node:zlib";
import { inspectPng } from "../../packages/api/src/images/png-validation";

const VALID_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const TRUNCATED_INDEXED_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAMAAAAoyzS7AAADAFBMVEX/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAXiZlVAAAACklEQVR42mNgAAAAAgAB5Sfe/AAAAABJRU5ErkJggg==";

const NON_PNG_IMAGES = [
  {
    mimeType: "image/jpeg",
    base64:
      "/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAADAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgj/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABykX//Z",
  },
  {
    mimeType: "image/webp",
    base64:
      "UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAMAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=",
  },
] as const;

function bytesOf(base64: string): ArrayBuffer {
  return Uint8Array.from(Buffer.from(base64, "base64")).buffer;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 1) === 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function indexedPng(sampleByte = 0): ArrayBuffer {
  const chunk = (type: string, data: Uint8Array) => {
    const result = new Uint8Array(12 + data.length);
    const view = new DataView(result.buffer);
    view.setUint32(0, data.length);
    result.set(new TextEncoder().encode(type), 4);
    result.set(data, 8);
    view.setUint32(8 + data.length, crc32(result.subarray(4, 8 + data.length)));
    return result;
  };
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, 1);
  headerView.setUint32(4, 1);
  header[8] = 1;
  header[9] = 3;
  const parts = [
    signature,
    chunk("IHDR", header),
    chunk("PLTE", Uint8Array.from([0xff, 0, 0])),
    chunk("IDAT", Uint8Array.from(deflateSync(Uint8Array.from([0, sampleByte])))),
    chunk("IEND", new Uint8Array()),
  ];
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result.buffer;
}

function corruptPngDeflateWithValidCrc(): ArrayBuffer {
  const bytes = new Uint8Array(bytesOf(VALID_PNG_BASE64));
  const view = new DataView(bytes.buffer);
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const typeOffset = offset + 4;
    const dataOffset = offset + 8;
    const dataEnd = dataOffset + length;
    if (String.fromCharCode(...bytes.subarray(typeOffset, dataOffset)) === "IDAT") {
      bytes[dataOffset + Math.floor(length / 2)] ^= 0xff;
      view.setUint32(dataEnd, crc32(bytes.subarray(typeOffset, dataEnd)));
      return bytes.buffer;
    }
    offset = dataEnd + 4;
  }
  throw new Error("PNG fixture has no IDAT chunk");
}

// A malformed file is refused with an InvalidPngError, whatever is wrong with it.
const invalidPng = { name: "InvalidPngError" };

describe("PNG byte validation", () => {
  it("fully decodes a valid PNG through every scanline", async () => {
    await expect(inspectPng(bytesOf(VALID_PNG_BASE64))).resolves.toEqual({
      mimeType: "image/png",
      width: 1,
      height: 1,
    });
  });

  it("accepts a fully validated indexed PNG", async () => {
    await expect(inspectPng(indexedPng())).resolves.toEqual({
      mimeType: "image/png",
      width: 1,
      height: 1,
    });
  });

  it("rejects an indexed PNG whose packed sample exceeds the palette", async () => {
    await expect(inspectPng(indexedPng(0x80))).rejects.toMatchObject(invalidPng);
  });

  it("rejects a truncated indexed PNG", async () => {
    await expect(inspectPng(bytesOf(TRUNCATED_INDEXED_PNG_BASE64))).rejects.toMatchObject(
      invalidPng,
    );
  });

  it("rejects a truncated PNG", async () => {
    const complete = new Uint8Array(bytesOf(VALID_PNG_BASE64));

    await expect(inspectPng(complete.slice(0, -1).buffer)).rejects.toMatchObject(invalidPng);
  });

  it("rejects corrupt PNG deflate data even when the chunk CRC is valid", async () => {
    await expect(inspectPng(corruptPngDeflateWithValidCrc())).rejects.toMatchObject(invalidPng);
  });

  it.each(NON_PNG_IMAGES)("rejects a decodable $mimeType image", async ({ base64 }) => {
    await expect(inspectPng(bytesOf(base64))).rejects.toMatchObject(invalidPng);
  });
});
