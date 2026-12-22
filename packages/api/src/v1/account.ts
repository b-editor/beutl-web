// v1/account is the authentication backbone: the ONLY place that mints access
// JWTs (createJwtToken) and refresh tokens (prepareRefreshToken), which every v3
// endpoint validates via api/auth.ts (getUserId). Do NOT retire this file;
// only its genuinely-dead sub-routes are deprecated. Preserve the JWT claim
// names and response fields; desktop clients treat refresh tokens as opaque.
// See docs/adr/0001-v1-account-is-the-auth-backbone.md for crypto migrations.
import { zValidator } from "@hono/zod-validator";
import { getIP } from "better-auth/api";
import { Hono } from "hono";
import { z } from "zod";
import { getUserIdFromHeaders } from "../api/auth";
import { apiErrorResponse } from "../api/error";
import { consumeRateLimits } from "../api/rate-limit";
import {
  createNativeAppAuth,
  consumeNativeAppAuthCode,
  findNativeAppAuthById,
  findNativeAppAuthBySessionId,
  updateNativeAppAuthForHandler,
  startRetryableTransaction,
} from "@beutl/db";
import { createNativeRefreshToken, rotateNativeRefreshTokenByToken } from "@beutl/db";
import { createHash, isAllowedNativeAuthContinueUrl, nativeAuthCallbackUrl } from "@beutl/core";
import { sign } from "hono/jwt";

const createAuthUriSchema = z.object({
  continue_uri: z.url(),
});

const refreshTokenSchema = z.object({
  refresh_token: z.string(),
  token: z.string(),
});

const exchangeSchema = z.object({
  code: z.string(),
  session_id: z.string(),
});

// v2.<base64(iv[12] || salt[16] || ciphertext || authenticationTag[16])>
const REFRESH_TOKEN_PREFIX = "v2.";
const REFRESH_TOKEN_CONTEXT = new TextEncoder().encode("beutl:refresh-token:v2");

async function getKeyMaterial(secret: string) {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return keyMaterial;
}

async function deriveKey(keyMaterial: CryptoKey, salt: Uint8Array) {
  return await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    {
      name: "AES-GCM",
      length: 256,
    },
    false,
    ["encrypt", "decrypt"],
  );
}

async function getKey(salt: Uint8Array) {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is not configured");
  }
  const keyMaterial = await getKeyMaterial(secret);
  return await deriveKey(keyMaterial, salt);
}

async function decryptRefreshToken(token: string) {
  // Never fall back to unauthenticated CBC, including after a GCM failure.
  if (!token.startsWith(REFRESH_TOKEN_PREFIX)) return null;
  const encoded = token.slice(REFRESH_TOKEN_PREFIX.length);
  const data = Buffer.from(encoded, "base64");
  // Buffer's base64 decoder is permissive; require the canonical encoding and
  // a complete IV, salt, non-empty ciphertext, and 128-bit authentication tag.
  if (data.length <= 12 + 16 + 16 || data.toString("base64") !== encoded) {
    return null;
  }
  const iv = data.subarray(0, 12);
  const salt = data.subarray(12, 28);
  const encryptedData = data.subarray(28);
  // Configuration failures must surface as server errors, not invalid tokens.
  const key = await getKey(salt);

  try {
    const decrypted = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv,
        additionalData: REFRESH_TOKEN_CONTEXT,
        tagLength: 128,
      },
      key,
      encryptedData,
    );

    return Buffer.from(decrypted).toString("utf8");
  } catch {
    // Invalid input and authentication failures share the same 401 response.
    return null;
  }
}

async function encryptRefreshToken(token: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await getKey(salt);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv,
      additionalData: REFRESH_TOKEN_CONTEXT,
      tagLength: 128,
    },
    key,
    Buffer.from(token, "utf8"),
  );

  const encoded = Buffer.concat([iv, salt, new Uint8Array(encrypted)]).toString("base64");
  return `${REFRESH_TOKEN_PREFIX}${encoded}`;
}

async function createJwtToken(userId: string) {
  const exp =
    Math.floor(Date.now() / 1000) + 60 * Number.parseInt(process.env.JWT_EXPIRATION_MINUTES ?? "5");
  const token = await sign(
    {
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": userId,
      jti: crypto.randomUUID(),
      iss: process.env.JWT_ISSUER,
      aud: process.env.JWT_AUDIENCE,
      exp: exp,
      nbf: Math.floor(Date.now() / 1000),
    },
    process.env.JWT_SECRET as string,
  );

  return {
    token,
    exp: new Date(exp * 1000),
  };
}

async function prepareRefreshToken() {
  const candidate = createRefreshTokenCandidate();
  const encToken = await encryptRefreshToken(candidate.rawToken);
  return {
    ...candidate,
    encToken,
  };
}

function createRefreshTokenCandidate() {
  const rawToken = crypto.randomUUID();
  const expirationDays = Number.parseInt(process.env.JWT_REFRESH_TOKEN_EXPIRATION_DAYS ?? "30");
  if (!Number.isFinite(expirationDays) || expirationDays <= 0) {
    throw new Error("JWT_REFRESH_TOKEN_EXPIRATION_DAYS is invalid");
  }
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * expirationDays);
  if (Number.isNaN(expires.getTime())) {
    throw new Error("JWT_REFRESH_TOKEN_EXPIRATION_DAYS is invalid");
  }

  return {
    rawToken,
    expires,
  };
}

const app = new Hono()
  .post("/createAuthUri", zValidator("json", createAuthUriSchema), async (c) => {
    const { continue_uri } = c.req.valid("json");

    const url = new URL(continue_uri);
    if (!isAllowedNativeAuthContinueUrl(url)) {
      return c.json(await apiErrorResponse("invalidRequestBody"), {
        status: 400,
      });
    }
    // Anyone can call this before signing in, and every call stores a row. Only Cloudflare's
    // overwritten header identifies the caller; getIP groups IPv6 addresses by /64.
    const ip = getIP(c.req.raw.headers, {
      advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    });
    const ipKey = await createHash(ip ?? "no-trusted-ip");
    const allowed = await consumeRateLimits(c, [
      { key: `native-auth-ip-minute:${ipKey}`, max: 30, windowMilliseconds: 60_000 },
      { key: `native-auth-ip-hour:${ipKey}`, max: 300, windowMilliseconds: 60 * 60_000 },
    ]);
    if (!allowed) {
      return c.json(
        await apiErrorResponse("unknown", {
          message: "Too many sign-in requests. Please try again later.",
        }),
        { status: 429 },
      );
    }
    const auth = await createNativeAppAuth({
      continueUrl: continue_uri,
    });
    const currentUrl = new URL(c.req.url);
    return c.json({
      auth_uri: `${currentUrl.origin}/account/native-auth/handler?identifier=${auth.id}`,
      session_id: auth.sessionId,
    });
  })
  // @deprecated Dead endpoint. The live native-auth handler is the page at
  // (auth-flow)/account/native-auth/handler/page.tsx (createAuthUri points there,
  // not at this API route). Kept until client telemetry confirms no desktop build
  // calls GET /api/v1/account/handler.
  .get("/handler", async (c) => {
    // Device-bound OAuth credentials must not mint independent legacy grants.
    const userId = await getUserIdFromHeaders(c.req.raw.headers);
    if (!userId) {
      return c.json(await apiErrorResponse("authenticationIsRequired"), {
        status: 401,
      });
    }
    const identifier = c.req.query("identifier");
    if (!identifier) {
      return c.json(await apiErrorResponse("invalidRequestBody"), {
        status: 400,
      });
    }
    const auth = await findNativeAppAuthById({
      id: identifier,
    });
    if (!auth) {
      return c.json(await apiErrorResponse("invalidRequestBody"), {
        status: 400,
      });
    }

    const code = crypto.randomUUID();
    const codeExpires = new Date(Date.now() + 1000 * 60 * 30);
    const { code: authCode, continueUrl } = await updateNativeAppAuthForHandler({
      id: identifier,
      userId,
      code,
      codeExpires,
    });

    let target: string;
    try {
      target = nativeAuthCallbackUrl(continueUrl, authCode ?? "");
    } catch {
      // A continue URL that is not allowed is the caller's input.
      return c.json(await apiErrorResponse("invalidRequestBody"), { status: 400 });
    }
    return c.redirect(target);
  })
  .post("/refresh", zValidator("json", refreshTokenSchema), async (c) => {
    const { refresh_token, token: _unusedAccessToken } = c.req.valid("json");

    const oldDecryptedRefreshToken = await decryptRefreshToken(refresh_token);
    if (!oldDecryptedRefreshToken) {
      return c.json(await apiErrorResponse("invalidRefreshToken"), {
        status: 401,
      });
    }

    const replacement = createRefreshTokenCandidate();
    const rotation = await rotateNativeRefreshTokenByToken({
      token: oldDecryptedRefreshToken,
      replacementToken: replacement.rawToken,
      replacementExpiresAt: replacement.expires,
      // Successful decryption is the provenance signal that allows a
      // pre-family native session to be adopted. Other DB callers omit it.
      legacyNativeSessionAdoption: {
        familyId: crypto.randomUUID(),
      },
    });
    if (!rotation) {
      return c.json(await apiErrorResponse("invalidRefreshToken"), {
        status: 401,
      });
    }

    const { exp: accessTokenExp, token: accessToken } = await createJwtToken(rotation.userId);
    const encryptedRefreshToken = await encryptRefreshToken(rotation.refreshToken);

    return c.json({
      token: accessToken,
      refresh_token: encryptedRefreshToken,
      expiration: accessTokenExp,
    });
  })
  .post("/code2jwt", zValidator("json", exchangeSchema), async (c) => {
    const { session_id, code } = c.req.valid("json");
    const auth = await findNativeAppAuthBySessionId({
      sessionId: session_id,
    });

    if (
      !auth ||
      !auth.codeExpires ||
      !auth.userId ||
      auth.codeExpires.valueOf() <= Date.now() ||
      auth.code !== code
    ) {
      return c.json(await apiErrorResponse("invalidRequestBody"), {
        status: 401,
      });
    }
    const userId = auth.userId;
    // Keep cryptography outside the retryable database transaction. A failed
    // token write must roll back consumption so the code remains usable.
    const prepared = await prepareRefreshToken();
    const { exp: accessTokenExp, token: accessToken } = await createJwtToken(userId);
    const refreshTokenFamilyId = crypto.randomUUID();
    const issued = await startRetryableTransaction(async (prisma) => {
      const consumed = await consumeNativeAppAuthCode({
        id: auth.id,
        sessionId: session_id,
        userId,
        code,
        prisma,
      });
      if (!consumed) return false;
      await createNativeRefreshToken({
        token: prepared.rawToken,
        expiresAt: prepared.expires,
        userId,
        refreshTokenFamilyId,
        prisma,
      });
      return true;
    });
    if (!issued) {
      return c.json(await apiErrorResponse("invalidRequestBody"), { status: 401 });
    }

    return c.json({
      token: accessToken,
      refresh_token: prepared.encToken,
      expiration: accessTokenExp,
    });
  });

export default app;
