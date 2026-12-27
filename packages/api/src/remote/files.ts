import { Hono } from "hono";
import { MAX_REMOTE_FILE_BYTES, boundedBody, createHash } from "@beutl/core";
import { getUserId } from "../api/auth";
import { apiErrorResponse } from "../api/error";
import { consumeRateLimits } from "../api/rate-limit";
import { getR2Bucket } from "../storage/r2-provider";

// Encrypted temporary storage for remote-control file transfers (b-editor/beutl#5562).
// The Worker stores and returns ciphertext only; the key travels on the end-to-end encrypted
// remote-control session. The receiver deletes the object with DELETE after receipt, or the
// remote-transfer/ lifecycle rule expires an abandoned object.
const ID = /^[a-f0-9]{32}$/u;
// What one account may upload in a day. An abandoned object lives for about a day too, so this
// also bounds what the account keeps stored. Counted in MiB: the counter is a 32-bit integer.
const MAX_DAILY_UPLOAD_MIB = 10 * 1024;

const files = new Hono<{ Variables: { userId: string } }>()
  .use(async (c, next) => {
    const userId = await getUserId(c);
    if (!userId) {
      c.header("Cache-Control", "no-store");
      c.header("Vary", "Authorization");
      c.header("X-Content-Type-Options", "nosniff");
      return c.json(await apiErrorResponse("authenticationIsRequired"), 401);
    }
    c.set("userId", userId);
    await next();
    c.res.headers.set("Cache-Control", "no-store");
    c.res.headers.set("Vary", "Authorization");
    c.res.headers.set("X-Content-Type-Options", "nosniff");
  })
  .put("/:id", async (c) => {
    const id = c.req.param("id");
    if (!ID.test(id)) return c.json({ message: "Invalid transfer ID" }, 400);
    const lengthHeader = c.req.header("Content-Length");
    if (lengthHeader === undefined || !/^\d+$/u.test(lengthHeader))
      return c.json({ message: "A Content-Length header is required" }, 411);
    const length = Number(lengthHeader);
    if (!Number.isSafeInteger(length) || length < 0)
      return c.json({ message: "A Content-Length header is required" }, 411);
    if (length > MAX_REMOTE_FILE_BYTES)
      return c.json({ message: "The temporary file is too large" }, 413);
    const bucket = getR2Bucket();
    if (!bucket.put) return c.json({ message: "Temporary storage is not configured" }, 503);
    // Stream the ciphertext straight into storage with a known length, so concurrent uploads do not
    // each hold a full file buffer in the Worker.
    const body = c.req.raw.body;
    if (length > 0 && !body) return c.json({ message: "The upload body is missing" }, 400);
    const allowed = await consumeRateLimits(c, [
      {
        key: `remote-transfer-user-day:${await createHash(c.get("userId"))}`,
        max: MAX_DAILY_UPLOAD_MIB,
        windowMilliseconds: 24 * 60 * 60_000,
        cost: Math.max(1, Math.ceil(length / (1024 * 1024))),
      },
    ]);
    if (!allowed) return c.json({ message: "The daily limit for temporary files is reached" }, 429);
    let value: ArrayBuffer | ReadableStream<Uint8Array> = new ArrayBuffer(0);
    let fixed: {
      readable: ReadableStream<Uint8Array>;
      writable: WritableStream<Uint8Array>;
    } | null = null;
    let abort: AbortController | null = null;
    let pumping: Promise<void> | null = null;
    if (length > 0) {
      const bounded = boundedBody(body!, length);
      const FixedLength = (
        globalThis as unknown as {
          FixedLengthStream?: new (size: number) => {
            readable: ReadableStream<Uint8Array>;
            writable: WritableStream<Uint8Array>;
          };
        }
      ).FixedLengthStream;
      if (FixedLength) {
        fixed = new FixedLength(length);
        abort = new AbortController();
        pumping = bounded.pipeTo(fixed.writable, { signal: abort.signal });
        void pumping.catch(() => {
          // The downstream reader observes the aborted stream; suppress only pipeTo's duplicate rejection.
        });
        value = fixed.readable;
      } else {
        value = bounded;
      }
    }
    try {
      await bucket.put(`remote-transfer/${c.get("userId")}/${id}`, value, {
        contentLength: length,
        httpMetadata: { contentType: "application/octet-stream" },
      });
      await pumping;
    } finally {
      abort?.abort();
      if (fixed && !fixed.readable.locked) await fixed.readable.cancel().catch(() => {});
    }
    return c.body(null, 204);
  })
  .get("/:id", async (c) => {
    const id = c.req.param("id");
    if (!ID.test(id)) return c.json({ message: "Invalid transfer ID" }, 400);
    const bucket = getR2Bucket();
    if (!bucket.get) return c.json({ message: "Temporary storage is not configured" }, 503);
    const key = `remote-transfer/${c.get("userId")}/${id}`;
    const object = await bucket.get(key);
    if (!object)
      return c.json(
        await apiErrorResponse("assetNotFound", {
          message: "The temporary file is not available.",
        }),
        404,
      );
    // Stream the stored object without copying it through a second buffer. Delivery is
    // at-least-once: DELETE after the receiver confirms receipt, so an interrupted download can
    // be retried, and the lifecycle rule expires an abandoned object.
    const body = object.body ?? (object.arrayBuffer ? await object.arrayBuffer() : null);
    if (body === null) return c.json({ message: "The temporary file is not available." }, 503);
    return new Response(body, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/octet-stream",
        Vary: "Authorization",
        "X-Content-Type-Options": "nosniff",
      },
    });
  })
  .delete("/:id", async (c) => {
    const id = c.req.param("id");
    if (!ID.test(id)) return c.json({ message: "Invalid transfer ID" }, 400);
    const bucket = getR2Bucket();
    await bucket.delete?.(`remote-transfer/${c.get("userId")}/${id}`);
    return c.body(null, 204);
  });

export default files;
