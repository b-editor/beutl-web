import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  isSettingsSyncDocumentName,
  MAX_SETTINGS_SYNC_CLIENT_VERSION_LENGTH,
  MAX_SETTINGS_SYNC_DOCUMENT_BYTES,
  MAX_SETTINGS_SYNC_REQUEST_BYTES,
  MAX_SETTINGS_SYNC_REVISION,
  validNativeDeviceName,
} from "@beutl/core";
import {
  deleteAllSettingsSyncDocuments,
  deleteSettingsSyncDocument,
  getSettingsSyncDocument,
  listSettingsSyncDocuments,
  putSettingsSyncDocumentWithRevision,
  type SettingsSyncDocumentSummary,
} from "@beutl/db";
import { getUserId } from "../api/auth";
import { apiErrorResponse, type ApiErrorCode } from "../api/error";
import {
  isUploadLimitExceeded,
  parseJsonWithBodyLimit,
} from "../ai/upload-limits";

type Routes = { Variables: { userId: string } };

const putBodySchema = z
  .object({
    // null: the document must not exist yet.
    baseRevision: z.number().int().min(1).max(MAX_SETTINGS_SYNC_REVISION).nullable(),
    // Validated without copying, so the stored text is serialized from the
    // parsed value itself.
    content: z.custom<object>(
      (value) => typeof value === "object" && value !== null && !Array.isArray(value),
    ),
    // A client that writes absent members as null is treated as omitting them.
    deviceName: z.string().refine(validNativeDeviceName).nullish(),
    clientVersion: z.string().max(MAX_SETTINGS_SYNC_CLIENT_VERSION_LENGTH).nullish(),
  })
  .strict();

async function failure(
  c: Context<Routes>,
  errorCode: ApiErrorCode,
  status: 400 | 401 | 404 | 409 | 413,
) {
  return c.json(await apiErrorResponse(errorCode), status);
}

function summary(document: SettingsSyncDocumentSummary) {
  return {
    name: document.name,
    revision: document.revision,
    size: document.size,
    updatedAt: document.updatedAt,
    deviceName: document.deviceName,
    clientVersion: document.clientVersion,
  };
}

// Named JSON documents the desktop app merges itself. The server stores each
// one with a revision and accepts a write only against the current revision.
const settingsSync = new Hono<Routes>()
  .use(async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Vary", "Authorization");
    const userId = await getUserId(c);
    if (!userId) return failure(c, "authenticationIsRequired", 401);
    c.set("userId", userId);
    await next();
  })
  .get("/", async (c) => {
    const documents = await listSettingsSyncDocuments(c.get("userId"));
    return c.json({ documents: documents.map(summary) });
  })
  .delete("/", async (c) => {
    await deleteAllSettingsSyncDocuments(c.get("userId"));
    return c.body(null, 204);
  })
  .get("/:name", async (c) => {
    const name = c.req.param("name");
    if (!isSettingsSyncDocumentName(name)) return failure(c, "invalidRequestBody", 400);
    const document = await getSettingsSyncDocument(c.get("userId"), name);
    if (!document) return failure(c, "settingsSyncDocumentNotFound", 404);
    return c.json({ ...summary(document), content: JSON.parse(document.content) });
  })
  .put("/:name", async (c) => {
    const name = c.req.param("name");
    if (!isSettingsSyncDocumentName(name)) return failure(c, "invalidRequestBody", 400);

    let body: unknown;
    try {
      body = await parseJsonWithBodyLimit<unknown>(c.req, MAX_SETTINGS_SYNC_REQUEST_BYTES);
    } catch (error) {
      // The body cap leaves room only for a document within its own cap.
      if (isUploadLimitExceeded(error)) return failure(c, "settingsSyncDocumentTooLarge", 413);
      return failure(c, "invalidRequestBody", 400);
    }
    const parsed = putBodySchema.safeParse(body);
    if (!parsed.success) return failure(c, "invalidRequestBody", 400);

    let content: string;
    try {
      content = JSON.stringify(parsed.data.content);
    } catch (error) {
      // Parsing is iterative but serializing recurses, so nesting deep enough
      // to fit in the body can still exhaust the stack.
      if (!(error instanceof RangeError)) throw error;
      return failure(c, "invalidRequestBody", 400);
    }
    const size = new TextEncoder().encode(content).byteLength;
    if (size > MAX_SETTINGS_SYNC_DOCUMENT_BYTES) {
      return failure(c, "settingsSyncDocumentTooLarge", 413);
    }

    const result = await putSettingsSyncDocumentWithRevision({
      userId: c.get("userId"),
      name,
      baseRevision: parsed.data.baseRevision,
      content,
      size,
      deviceName: parsed.data.deviceName ?? null,
      clientVersion: parsed.data.clientVersion ?? null,
    });
    if (result.status === "conflict") return failure(c, "settingsSyncConflict", 409);
    if (result.status === "limitReached") {
      return failure(c, "settingsSyncDocumentLimitReached", 409);
    }
    return c.json({ name, revision: result.revision, updatedAt: result.updatedAt });
  })
  // Takes no revision: the client deletes a document it no longer refers to.
  .delete("/:name", async (c) => {
    const name = c.req.param("name");
    if (!isSettingsSyncDocumentName(name)) return failure(c, "invalidRequestBody", 400);
    const deleted = await deleteSettingsSyncDocument(c.get("userId"), name);
    if (!deleted) return failure(c, "settingsSyncDocumentNotFound", 404);
    return c.body(null, 204);
  });

export default settingsSync;
