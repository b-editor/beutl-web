import {
  createDpopReplayStore,
  getConfirmationJkt,
  requestToResourceInput,
  verifyAccessTokenRequest,
} from "better-auth/oauth2";
import { getDb } from "@beutl/db";
import {
  NATIVE_SCOPE,
  isNativeClientId,
  nativeOAuthConfirmation,
  nativeOAuthIssuer,
  nativeOAuthResource,
} from "@beutl/core";

/** `deviceId` is the sign-in that revokeNativeDevice ends. Null for a token that names none. */
export type RequestIdentity = { userId: string; deviceId: string | null };

export async function verifyNativeOAuthRequest(request: Request): Promise<RequestIdentity | null> {
  try {
    const db = await getDb();
    const payload = await verifyAccessTokenRequest(requestToResourceInput(request), {
      jwksUrl: `${nativeOAuthIssuer()}/jwks`,
      verifyOptions: {
        issuer: nativeOAuthIssuer(),
        audience: nativeOAuthResource(),
        algorithms: ["ES256"],
      },
      requiredScopes: [NATIVE_SCOPE],
      dpop: {
        signingAlgorithms: ["ES256"],
        replayStore: createDpopReplayStore({
          reserveVerificationValue: async (data) => {
            const result = await db.verification.createMany({
              data: { ...data, id: `native-dpop:${data.identifier}` },
              skipDuplicates: true,
            });
            return result.count === 1;
          },
        }),
      },
    });
    const keyThumbprint = getConfirmationJkt(payload.cnf);
    if (!payload.sub || !isNativeClientId(payload.client_id) || !keyThumbprint) return null;
    // JWT signatures alone cannot reflect a device disconnection. Consult the provider-owned grant.
    const activeGrant = await db.oauthRefreshToken.findFirst({
      where: {
        userId: payload.sub,
        clientId: payload.client_id,
        revoked: null,
        expiresAt: { gt: new Date() },
        confirmation: nativeOAuthConfirmation(keyThumbprint),
      },
      select: { id: true },
    });
    if (!activeGrant) return null;
    // A refresh already in flight must not restore a disconnected registration.
    const device = await db.nativeDevice.findUnique({
      where: {
        userId_clientId_keyThumbprint: {
          userId: payload.sub,
          clientId: payload.client_id,
          keyThumbprint,
        },
      },
      select: { id: true },
    });
    return device ? { userId: payload.sub, deviceId: device.id } : null;
  } catch {
    // Invalid proofs, revoked grants, and unavailable verification all fail closed as unauthenticated.
    return null;
  }
}
