import { Hono } from "hono";
import { apiErrorResponse } from "../api/error";
import type { Prisma } from "@prisma/client";
import { getUserId } from "../api/auth";
import { getContentUrl } from "../content-url";
import { findProfileForApi } from "@beutl/db";
import { getStorageEntitlement } from "../storage-entitlements";

// The AI service is discontinued. Beutl 2.0.0-preview.8 to preview.23 cannot
// read the entitlements without its fields, so they stay and say that the
// account has no plan and can start nothing.
const NO_AI_ENTITLEMENTS = {
  plan: null,
  subscriptionStatus: null,
  currentPeriodStart: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  grant: null,
  canUseAi: false,
  balance: {
    monthlyUsage: { usedPercent: 0, remainingPercent: 100, isExhausted: false },
    additionalCredits: 0,
    hasAdditionalCreditDebt: false,
  },
  // An operation the answer leaves out counts as not refused.
  availability: {
    "image.generate": false,
    "image.edit.remove_background": false,
    "image.edit.upscale": false,
    "image.edit.restyle": false,
    "image.edit.remove_object": false,
    "image.edit.outpaint": false,
    "video.generate": false,
    "video.edit": false,
    "video.extend": false,
    "video.motion": false,
    "audio.transcribe": false,
    "subtitle.translate": false,
  },
  modelAvailability: {},
} as const;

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

    return c.json({ ...NO_AI_ENTITLEMENTS, storage: await getStorageEntitlement(currentUserId) });
  })
  // Asked by the same releases before they start an AI operation.
  .post("/ai-availability", async (c) => {
    if (!(await getUserId(c))) {
      return c.json(await apiErrorResponse("authenticationIsRequired"), {
        status: 401,
      });
    }
    return c.json({ available: false });
  });

export default app;
