import { Hono } from "hono";
import { MAX_REMOTE_FILE_BYTES, boundedBody } from "@beutl/core";
import { getUserId } from "../api/auth";
import { apiErrorResponse } from "../api/error";
import { getR2Bucket } from "../ai/r2-provider";

// Encrypted temporary storage for remote-control file transfers (b-editor/beutl#5562).
// The Worker stores and returns ciphertext only; the key travels on the end-to-end encrypted
// remote-control session. The receiver deletes the object with DELETE after receipt, or the
// remote-transfer/ lifecycle rule expires an abandoned object.
const ID = /^[a-f0-9]{32}$/u;

const files = new Hono<{ Variables: { userId: string } }>()
  .use(async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Vary", "Authorization");
    const userId = await getUserId(c);
    if (!userId) return c.json(await apiErrorResponse("authenticationIsRequired"), 401);
    c.set("userId", userId);
    await next();
  })
  .put("/:id", async (c) => {
    const id = c.req.param("id");
    if (!ID.test(id)) return c.json({ message: "Invalid transfer ID" }, 400);
    const length = Number(c.req.header("Content-Length") ?? "");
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
    await bucket.put(
      `remote-transfer/${c.get("userId")}/${id}`,
      body ? boundedBody(body, length) : new ArrayBuffer(0),
      {
        contentLength: length,
        httpMetadata: { contentType: "application/octet-stream" },
      },
    );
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
    // Stream the stored object without copying it through a second buffer. DELETE after the
    // receiver confirms receipt, so an interrupted download can be retried.
    const body = object.body ?? (object.arrayBuffer ? await object.arrayBuffer() : null);
    if (body === null) return c.json({ message: "The temporary file is not available." }, 503);
    return new Response(body, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/octet-stream",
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
