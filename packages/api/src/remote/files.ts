import { Hono } from "hono";
import { MAX_REMOTE_FILE_BYTES } from "@beutl/core";
import { getUserId } from "../api/auth";
import { apiErrorResponse } from "../api/error";
import { getR2Bucket } from "../ai/r2-provider";

// Encrypted temporary storage for remote-control file transfers (b-editor/beutl#5562).
// The Worker stores and returns ciphertext only; the key travels on the end-to-end encrypted
// remote-control session. A GET consumes the object so it is deleted once received.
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
    const length = Number(c.req.header("Content-Length") ?? "0");
    if (Number.isFinite(length) && length > MAX_REMOTE_FILE_BYTES)
      return c.json({ message: "The temporary file is too large" }, 413);
    const body = await c.req.arrayBuffer();
    if (body.byteLength > MAX_REMOTE_FILE_BYTES)
      return c.json({ message: "The temporary file is too large" }, 413);
    const bucket = getR2Bucket();
    if (!bucket.put) return c.json({ message: "Temporary storage is not configured" }, 503);
    await bucket.put(`remote-transfer/${c.get("userId")}/${id}`, body, {
      httpMetadata: { contentType: "application/octet-stream" },
    });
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
    const bytes = object.arrayBuffer
      ? await object.arrayBuffer()
      : await new Response(object.body!).arrayBuffer();
    // One-shot: received means deleted.
    if (bucket.delete) await bucket.delete(key);
    return new Response(bytes, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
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
