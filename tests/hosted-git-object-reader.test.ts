import { expect, it, vi } from "vite-plus/test";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { GitObjectReader } from "../packages/api/src/git/object-reader";
import { readGitRepository } from "../packages/api/src/git/git-http";
import { buildGitPackIndex, crc32, packEntryHeader } from "../packages/api/src/git/pack-writer";

const inflates = vi.hoisted(() => ({ count: 0 }));
vi.mock("node:zlib", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:zlib")>();
  return {
    ...actual,
    inflateSync: (...args: Parameters<typeof actual.inflateSync>) => {
      inflates.count++;
      return actual.inflateSync(...args);
    },
  };
});

const repoId = "12345678-1234-1234-1234-123456789abc";
const root = `git/repos/${repoId}/repo.git/`;

class Bucket {
  objects = new Map<string, Uint8Array>();
  async get(key: string) {
    const bytes = this.objects.get(key);
    if (!bytes) return null;
    return {
      size: bytes.length,
      body: new Response(bytes).body!,
      arrayBuffer: async () => Uint8Array.from(bytes).buffer,
    };
  }
  async put(key: string, bytes: Uint8Array) {
    this.objects.set(key, Uint8Array.from(bytes));
  }
  async head(key: string) {
    const bytes = this.objects.get(key);
    return bytes ? { size: bytes.length } : null;
  }
  async delete(key: string | string[]) {
    for (const k of Array.isArray(key) ? key : [key]) this.objects.delete(k);
  }
  async list({ prefix, delimiter }: { prefix: string; delimiter?: string }) {
    const objects: { key: string; size: number }[] = [],
      prefixes = new Set<string>();
    for (const [key, bytes] of this.objects)
      if (key.startsWith(prefix)) {
        const index = delimiter ? key.slice(prefix.length).indexOf(delimiter) : -1;
        if (index >= 0) prefixes.add(key.slice(0, prefix.length + index + delimiter!.length));
        else objects.push({ key, size: bytes.length });
      }
    return { objects, delimitedPrefixes: [...prefixes], truncated: false };
  }
}

function unsigned(value: number): Buffer {
  const bytes: number[] = [];
  do {
    bytes.push((value & 127) | (value >= 128 ? 128 : 0));
    value = Math.floor(value / 128);
  } while (value);
  return Buffer.from(bytes);
}
function offsetDistance(distance: number): Buffer {
  const bytes = [distance & 127];
  for (
    let remaining = Math.floor(distance / 128);
    remaining;
    remaining = Math.floor(remaining / 128)
  ) {
    remaining--;
    bytes.unshift(128 | (remaining & 127));
  }
  return Buffer.from(bytes);
}
function blobOid(data: Uint8Array): string {
  return createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
}

it("reuses a stored OFS_DELTA ancestor's header across distinct incoming bases", async () => {
  const stored = Buffer.from("x");
  const ancestor = Buffer.alloc(100, 97);
  const first = Buffer.from("ab");
  const second = Buffer.from("cd");
  const delta = (source: Uint8Array, target: Uint8Array) =>
    Buffer.concat([
      unsigned(source.length),
      unsigned(target.length),
      Buffer.from([target.length]),
      target,
    ]);
  const ancestorDelta = delta(stored, ancestor);
  const firstDelta = delta(ancestor, first);
  const secondDelta = delta(ancestor, second);

  const bucket = new Bucket();
  const header = Buffer.alloc(12);
  header.write("PACK");
  header.writeUInt32BE(2, 4);
  header.writeUInt32BE(4, 8);
  const entries: { bytes: Buffer; oid: string; offset: number }[] = [];
  let offset = header.length;
  const add = (type: number, payload: Buffer, oid: string, baseOffset?: number) => {
    const distance =
      baseOffset === undefined ? Buffer.alloc(0) : offsetDistance(offset - baseOffset);
    const bytes = Buffer.concat([
      Buffer.from(packEntryHeader(type, payload.length)),
      distance,
      deflateSync(payload),
    ]);
    entries.push({ bytes, oid, offset });
    offset += bytes.length;
  };
  add(3, stored, blobOid(stored));
  const storedOffset = entries[0].offset;
  add(6, ancestorDelta, blobOid(ancestor), storedOffset);
  const ancestorOffset = entries[1].offset;
  add(6, firstDelta, blobOid(first), ancestorOffset);
  add(6, secondDelta, blobOid(second), ancestorOffset);
  const packBytes = Buffer.concat([header, ...entries.map((entry) => entry.bytes)]);
  const checksum = createHash("sha1").update(packBytes).digest();
  const index = buildGitPackIndex(
    entries.map((entry) => ({ oid: entry.oid, crc: crc32([entry.bytes]), offset: entry.offset })),
    checksum,
  );
  const path = `${root}objects/pack/pack-${checksum.toString("hex")}`;
  bucket.objects.set(`${path}.pack`, Buffer.concat([packBytes, checksum]));
  bucket.objects.set(`${path}.idx`, index);

  const reader = new GitObjectReader(readGitRepository(bucket as never, repoId));
  const inspect = () => undefined;
  expect((await reader.info(blobOid(first), undefined, undefined, inspect))?.size).toBe(
    first.length,
  );
  inflates.count = 0;
  expect((await reader.info(blobOid(second), undefined, undefined, inspect))?.size).toBe(
    second.length,
  );
  expect(inflates.count).toBe(1);
});

it("caches a stored delta header by physical pack entry", async () => {
  const reader = new GitObjectReader({} as never);
  // entrySize is private; this exercises the physical-entry cache without a
  // repository so a fresh OFS_DELTA base entry cannot inflate the delta again.
  const entrySize = (
    reader as unknown as {
      entrySize(entry: unknown): Promise<number>;
    }
  ).entrySize.bind(reader);
  const delta = Buffer.from([1, 2, 2, 97, 98]);
  let reads = 0;
  const entry = () =>
    Object.defineProperty(
      {
        type: 6,
        size: delta.length,
        base: "0".repeat(40),
        packId: "git/repos/test.git/objects/pack/pack-a@12",
      },
      "data",
      {
        get() {
          reads++;
          return deflateSync(delta);
        },
      },
    );

  for (let i = 0; i < 5; i++) expect(await entrySize(entry())).toBe(2);
  // inflateEntry reads the data twice; five visits still inflate only once.
  expect(reads).toBe(2);
});
