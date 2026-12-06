import { expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { GitObjectReader } from "../packages/api/src/git/object-reader";

it("caches a stored delta header by physical pack entry", async () => {
  const reader = new GitObjectReader({} as never);
  // entrySize is private; this exercises the physical-entry cache without a
  // repository so a fresh OFS_DELTA base entry cannot inflate the delta again.
  const entrySize = (reader as unknown as {
    entrySize(entry: unknown): Promise<number>;
  }).entrySize.bind(reader);
  const delta = Buffer.from([1, 2, 2, 97, 98]);
  let reads = 0;
  const entry = () => Object.defineProperty({
    type: 6,
    size: delta.length,
    base: "0".repeat(40),
    packId: "git/repos/test.git/objects/pack/pack-a@12",
  }, "data", {
    get() {
      reads++;
      return deflateSync(delta);
    },
  });

  for (let i = 0; i < 5; i++) expect(await entrySize(entry())).toBe(2);
  // inflateEntry reads the data twice; five visits still inflate only once.
  expect(reads).toBe(2);
});
