import { decode, verify as jwtVerify } from "hono/jwt";
import type { Context } from "hono";
import { isRefreshTokenFamilyActive } from "@beutl/db";
import { verifyNativeOAuthRequest, type RequestIdentity } from "./oauth-auth";

const nameIdentifierClaim = "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier";
/** Names the refresh token family that a legacy access token was issued with. */
export const refreshTokenFamilyClaim = "refresh_token_family";

function hasValidNumericDateClaims(payload: Record<string, unknown>) {
  return ["exp", "nbf", "iat"].every((claim) => {
    const value = payload[claim];
    return value === undefined || (typeof value === "number" && Number.isFinite(value));
  });
}

async function readBearer(authHeader: string | null) {
  if (!authHeader) return null;
  const match = /^Bearer[\t ]+([^\s]+)[\t ]*$/iu.exec(authHeader);
  if (!match) return null;

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is not configured");
  }

  try {
    const issuer = process.env.JWT_ISSUER;
    const audience = process.env.JWT_AUDIENCE;
    const payload = await jwtVerify(match[1], secret, {
      alg: "HS256",
      ...(issuer ? { iss: issuer } : {}),
      ...(audience ? { aud: audience } : {}),
    });
    if (!hasValidNumericDateClaims(payload)) {
      return null;
    }

    const now = Math.floor(Date.now() / 1000);
    if (
      (payload.exp !== undefined && payload.exp <= now) ||
      (payload.nbf !== undefined && payload.nbf > now) ||
      (payload.iat !== undefined && payload.iat > now)
    ) {
      return null;
    }

    const userId = payload[nameIdentifierClaim];
    return typeof userId === "string" && userId.trim().length > 0
      ? { userId, familyId: payload[refreshTokenFamilyClaim] }
      : null;
  } catch {
    // Only the token is read here (the secret was checked above), so a token
    // that cannot be verified is simply not an identity.
    return null;
  }
}

async function verifyBearer(authHeader: string | null): Promise<RequestIdentity | null> {
  const token = await readBearer(authHeader);
  if (!token) return null;
  const { userId, familyId } = token;
  // Only tokens issued before the claim existed lack it, and those expire within minutes.
  if (familyId === undefined) return { userId, deviceId: null };
  // The signature stays valid after a revocation. Without this check, a revoked sign-in could
  // still create credentials that outlive it, such as a Git access token.
  return typeof familyId === "string" && (await isRefreshTokenFamilyActive({ familyId, userId }))
    ? { userId, deviceId: familyId }
    : null;
}

const authenticatedRequests = new WeakMap<Request, Promise<RequestIdentity | null>>();

export function getRequestIdentity(request: Request) {
  let result = authenticatedRequests.get(request);
  if (!result) {
    const authorization = request.headers.get("Authorization");
    result = /^DPoP[\t ]/iu.test(authorization ?? "")
      ? verifyNativeOAuthRequest(request)
      : verifyBearer(authorization);
    authenticatedRequests.set(request, result);
  }
  return result;
}

export async function getUserIdFromRequest(request: Request) {
  return (await getRequestIdentity(request))?.userId ?? null;
}

export async function tryGetUserIdFromRequest(request: Request) {
  try {
    return await getUserIdFromRequest(request);
  } catch (error) {
    console.error("Optional authentication failed", error);
    return null;
  }
}

export async function getUserId(c: Context) {
  return getUserIdFromRequest(c.req.raw);
}

export async function getUserIdFromHeaders(headers: Headers) {
  return (await verifyBearer(headers.get("Authorization")))?.userId ?? null;
}

export async function tryGetUserIdFromHeaders(headers: Headers) {
  try {
    return await getUserIdFromHeaders(headers);
  } catch (error) {
    // Optional identity lookups (for example, public content downloads) must
    // remain anonymous when authentication is unavailable or misconfigured,
    // but the misconfiguration itself still has to be seen.
    console.error("Optional bearer authentication failed", error);
    return null;
  }
}

export function getUserIdFromToken(token: string) {
  // Decode-only helper. Do not use for authorization because it does not verify the JWT signature.
  const { payload } = decode(token);
  const userId = payload[nameIdentifierClaim];
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new Error("JWT does not contain a valid user identifier");
  }
  return userId;
}
