import { oauthProvider, verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { jwt } from "better-auth/plugins/jwt";
import {
  APIError,
  createAuthMiddleware,
  getAuthoritativeSessionFromCtx,
  isAPIError,
} from "better-auth/api";
import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { verifyDpopProof } from "better-auth/oauth2";
import {
  endReplayedNativeGrant,
  findReplayedNativeGrant,
  hasRecentPasskeyConfirmation,
} from "@beutl/db";
import {
  isNativeClientId,
  NATIVE_SCOPES,
  NATIVE_SCOPE,
  nativeOAuthIssuer,
  nativeOAuthConfirmationJkt,
  nativeOAuthResource,
  validNativeDeviceName,
} from "@beutl/core";

export function nativeOAuthPlugins(prisma: PrismaClient) {
  return [
    jwt({ jwt: { issuer: nativeOAuthIssuer() }, jwks: { keyPairConfig: { alg: "ES256" } } }),
    oauthProvider({
      loginPage: "/account/native-auth/oauth-sign-in",
      consentPage: "/account/native-auth/handler",
      scopes: [...NATIVE_SCOPES],
      grantTypes: ["authorization_code", "refresh_token"],
      // A device that never received its new tokens sends the previous refresh token
      // again. For this long it gets the same response back instead of losing its grant:
      // longer than the 100 seconds the desktop client waits for an answer.
      refreshTokenReuseInterval: 120,
      allowDynamicClientRegistration: false,
      allowUnauthenticatedClientRegistration: false,
      clientPrivileges: () => false,
      resourcePrivileges: () => false,
      // Only the migration-provisioned native client is available; there is no DCR.
      enforcePerClientResources: false,
      resources: [
        {
          identifier: nativeOAuthResource(),
          name: "Beutl API",
          allowedScopes: [...NATIVE_SCOPES],
          accessTokenTtl: 15 * 60,
          dpopBoundAccessTokensRequired: true,
        },
      ],
      dpop: { signingAlgorithms: ["ES256"] },
      customTokenResponseFields: async ({ grantType, user, verificationValue }) => {
        if (grantType !== "authorization_code" || !user || !verificationValue) return {};
        const query = verificationValue.query;
        const name = (query as typeof query & { device_name?: unknown }).device_name;
        const keyThumbprint = query.dpop_jkt;
        const clientId = query.client_id;
        if (!isNativeClientId(clientId) || !validNativeDeviceName(name) || !keyThumbprint) {
          throw new APIError("BAD_REQUEST", { error: "invalid_request" });
        }
        await prisma.nativeDevice.upsert({
          where: {
            userId_clientId_keyThumbprint: {
              userId: user.id,
              clientId,
              keyThumbprint,
            },
          },
          create: { userId: user.id, clientId, keyThumbprint, name: name.trim() },
          update: { name: name.trim() },
        });
        return {};
      },
    }),
  ];
}

// The provider's default token storage: SHA-256, base64url without padding.
const storedToken = (token: string) => createHash("sha256").update(token).digest("base64url");

// Says why a token request failed. Tokens, codes, verifiers and proofs are never logged.
function warnTokenRejected(body: unknown, status: unknown, reason: unknown, userId?: string) {
  const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 200) : undefined);
  const { grant_type, client_id } = (body ?? {}) as Record<string, unknown>;
  const { error, error_description } = (reason ?? {}) as Record<string, unknown>;
  console.warn("OAuth token request rejected", {
    grantType: text(grant_type),
    clientId: text(client_id),
    status,
    error: text(error),
    description: text(error_description),
    ...(userId ? { userId } : {}),
  });
}

// The provider answers a rotated refresh token that comes back after the reuse interval
// by deleting every grant of the account, which signs out the user's other devices too.
// Each desktop device has its own token lineage, bound to its key, so end only that one.
async function endReplayedDeviceGrant(
  body: unknown,
  request: Request | undefined,
  method: string | undefined,
) {
  const { grant_type, client_id, refresh_token } = (body ?? {}) as Record<string, unknown>;
  if (
    grant_type !== "refresh_token" ||
    !isNativeClientId(client_id) ||
    typeof refresh_token !== "string"
  )
    return;
  const stored = storedToken(refresh_token);
  const replay = await findReplayedNativeGrant(stored);
  const expectedJkt = replay ? nativeOAuthConfirmationJkt(replay.confirmation) : null;
  const proofJwt = request?.headers.get("dpop");
  if (!replay || !expectedJkt || !proofJwt) return;
  let verifiedJkt: string;
  try {
    verifiedJkt = (
      await verifyDpopProof({
        proofJwt,
        method: method ?? request?.method ?? "POST",
        url: request?.url ?? `${nativeOAuthIssuer()}/oauth2/token`,
        expectedJkt,
        signingAlgorithms: ["ES256"],
      })
    ).jkt;
  } catch {
    // A missing or invalid proof never ends a device's grants; the provider rejects the token itself.
    return;
  }
  const userId = await endReplayedNativeGrant(stored, verifiedJkt);
  if (!userId) return;
  const reason = { error: "invalid_grant", error_description: "invalid refresh token" };
  // A rejection thrown from a before hook never reaches the after hook.
  warnTokenRejected(body, 400, reason, userId);
  throw new APIError("BAD_REQUEST", reason);
}

export const nativeOAuthAfter = createAuthMiddleware(async (ctx) => {
  const returned = ctx.context.returned;
  if (ctx.path === "/oauth2/token" && isAPIError(returned))
    warnTokenRejected(ctx.body, returned.statusCode, returned.body);
});

async function requirePasskeyConfirmation(userId: string, sessionId: string) {
  if (await hasRecentPasskeyConfirmation({ userId, sessionId })) return;
  throw new APIError("FORBIDDEN", {
    code: "PASSKEY_VERIFICATION_REQUIRED",
    message: "Confirm with your passkey",
  });
}

// A passkey added with a stolen session would pass every later passkey confirmation, so an
// account that has passkeys must confirm with one of them before it gets another.
export const passkeyRegistrationBefore = createAuthMiddleware(async (ctx) => {
  if (
    ctx.path !== "/passkey/generate-register-options" &&
    ctx.path !== "/passkey/verify-registration"
  )
    return;
  // The endpoint itself refuses a request without a session.
  const session = await getAuthoritativeSessionFromCtx(ctx);
  if (session) await requirePasskeyConfirmation(session.user.id, session.session.id);
});

export const nativeOAuthBefore = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/oauth2/token") {
    return endReplayedDeviceGrant(ctx.body, ctx.request, ctx.method);
  }
  if (ctx.path === "/oauth2/authorize") {
    // Match the provider's parameter source, including form POSTs and duplicate parameters.
    const params = ctx.method === "POST" ? ctx.body : ctx.query;
    if (isNativeClientId(params?.client_id)) {
      const scopes = typeof params.scope === "string" ? params.scope.split(" ") : [];
      const prompts = typeof params.prompt === "string" ? params.prompt.split(" ") : [];
      if (
        !validNativeDeviceName(params.device_name) ||
        !NATIVE_SCOPES.every((scope) => scopes.includes(scope)) ||
        !prompts.includes("consent")
      ) {
        throw new APIError("BAD_REQUEST", { error: "invalid_request" });
      }
    }
    return;
  }
  if (ctx.path !== "/oauth2/consent" || ctx.body?.accept !== true) return;
  const session = await getAuthoritativeSessionFromCtx(ctx);
  if (!session) throw new APIError("UNAUTHORIZED");
  await requirePasskeyConfirmation(session.user.id, session.session.id);
});

export async function readNativeOAuthQuery(query: string, secret: string) {
  if (!(await verifyOAuthQueryParams(query, secret))) return null;
  const params = new URLSearchParams(query);
  const name = params.get("device_name");
  const clientId = params.get("client_id");
  if (
    !isNativeClientId(clientId) ||
    !validNativeDeviceName(name) ||
    !params.get("scope")?.split(" ").includes(NATIVE_SCOPE)
  )
    return null;
  return { name, params, clientId };
}
