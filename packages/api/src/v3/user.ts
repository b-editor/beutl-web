import { Hono } from "hono";
import { apiErrorResponse } from "../api/error";
import type { Prisma } from "@prisma/client";
import { getUserId } from "../api/auth";
import { getContentUrl } from "../content-url";
import { findProfileForApi, getDb } from "@beutl/db";
import { canStartAiOperation, getEntitlements } from "../ai/entitlements";
import { getStorageEntitlement } from "../storage-entitlements";
import { isUploadLimitExceeded, parseJsonWithBodyLimit } from "../ai/upload-limits";
import { z } from "zod";
import { MAX_AI_AUDIO_DURATION_SECONDS } from "../ai/audio-metadata";
import {
  AI_IMAGE_ASPECT_RATIOS,
  AI_IMAGE_BACKGROUNDS,
  AI_MAX_IMAGE_REFERENCES,
  AI_VIDEO_ASPECT_RATIOS,
  AI_VIDEO_RESOLUTIONS,
  isAiVideoDurationSeconds,
  MAX_AI_VIDEO_DURATION_SECONDS,
  MAX_MODEL_ID_LENGTH,
} from "@beutl/core";

// Which model the question is about. Omitting it asks about the operation's
// default, which is what a client that never offers a choice will send.
const model = z.string().min(1).max(MAX_MODEL_ID_LENGTH).optional();

const aiAvailabilityRequestSchema = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("image.generate"),
      model,
      referenceImages: z.number().int().min(0).max(AI_MAX_IMAGE_REFERENCES).optional(),
      aspectRatio: z.enum(AI_IMAGE_ASPECT_RATIOS).optional(),
      background: z.enum(AI_IMAGE_BACKGROUNDS).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.enum([
        "image.edit.remove_background",
        "image.edit.upscale",
        "image.edit.restyle",
        "image.edit.remove_object",
        "image.edit.outpaint",
      ]),
      model,
    })
    .strict(),
  z
    .object({
      operation: z.literal("video.generate"),
      durationSeconds: z.number().refine(isAiVideoDurationSeconds),
      resolution: z.enum(AI_VIDEO_RESOLUTIONS).optional(),
      generateAudio: z.boolean().optional(),
      aspectRatio: z.enum(AI_VIDEO_ASPECT_RATIOS).optional(),
      model,
    })
    .strict(),
  z
    .object({
      operation: z.literal("video.edit"),
      // An edit inherits its source's measured (possibly fractional) length.
      durationSeconds: z.number().finite().positive().max(MAX_AI_VIDEO_DURATION_SECONDS),
      model,
    })
    .strict(),
  z
    .object({
      operation: z.enum(["video.extend", "video.motion"]),
      durationSeconds: z.number().refine(isAiVideoDurationSeconds),
      model,
    })
    .strict(),
  z
    .object({
      operation: z.literal("audio.transcribe"),
      durationSeconds: z.number().finite().positive().max(MAX_AI_AUDIO_DURATION_SECONDS),
      model,
    })
    .strict(),
  z
    .object({
      operation: z.literal("subtitle.translate"),
      characterCount: z.number().int().positive().max(20_000),
      model,
    })
    .strict(),
]);

export async function getUserProfile(query: Prisma.ProfileWhereInput, request?: Request) {
  const profile = await findProfileForApi({ where: query });
  if (!profile) {
    return null;
  }
  return {
    id: profile.userId,
    name: profile.userName,
    displayName: profile.displayName || profile.userName,
    bio: profile.bio,
    iconId: profile.iconFileId,
    iconUrl: await getContentUrl(profile.iconFileId, request),
  };
}

const app = new Hono()
  .get("/", async (c) => {
    const currentUserId = await getUserId(c);
    if (!currentUserId) {
      return c.json(await apiErrorResponse("authenticationIsRequired"), {
        status: 401,
      });
    }
    const profile = await getUserProfile(
      {
        userId: currentUserId,
      },
      c.req.raw,
    );
    if (!profile) {
      return c.json(await apiErrorResponse("userNotFound"), { status: 404 });
    }
    return c.json(profile);
  })
  .get("/entitlements", async (c) => {
    const currentUserId = await getUserId(c);
    if (!currentUserId) {
      return c.json(await apiErrorResponse("authenticationIsRequired"), {
        status: 401,
      });
    }

    // The AI fields keep their names, order, and types; `storage` is added
    // beside them so existing desktop clients keep parsing the response.
    // One client serves both reads: in the Worker every getDb() call opens
    // its own connection, and this handler has no reason to hold two.
    const prisma = await getDb();
    const [entitlements, storage] = await Promise.all([
      getEntitlements(currentUserId, { prisma, rawImageInputs: true }),
      getStorageEntitlement(currentUserId, { prisma }),
    ]);
    return c.json({ ...entitlements, storage });
  })
  .post("/ai-availability", async (c) => {
    const currentUserId = await getUserId(c);
    if (!currentUserId) {
      return c.json(await apiErrorResponse("authenticationIsRequired"), {
        status: 401,
      });
    }

    let body: unknown;
    try {
      body = await parseJsonWithBodyLimit<unknown>(c.req);
    } catch (error) {
      return c.json(await apiErrorResponse("invalidRequestBody"), {
        status: isUploadLimitExceeded(error) ? 413 : 400,
      });
    }
    const parsed = aiAvailabilityRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(await apiErrorResponse("invalidRequestBody"), {
        status: 400,
      });
    }

    return c.json({
      available: await canStartAiOperation(currentUserId, parsed.data, { rawImageInputs: true }),
    });
  });

export default app;
