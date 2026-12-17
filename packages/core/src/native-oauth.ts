export const NATIVE_CLIENT_ID = "beutl-desktop";
export const NATIVE_MOBILE_CLIENT_ID = "beutl-mobile";
export const NATIVE_CLIENT_IDS = [NATIVE_CLIENT_ID, NATIVE_MOBILE_CLIENT_ID] as const;
export type NativeClientId = (typeof NATIVE_CLIENT_IDS)[number];
export const NATIVE_CLIENT_NAME = "Beutl Desktop";
export const NATIVE_MOBILE_CLIENT_NAME = "Beutl Mobile";
export const NATIVE_SCOPE = "beutl:desktop";
export const NATIVE_SCOPES = [NATIVE_SCOPE, "offline_access"] as const;

export function isNativeClientId(value: unknown): value is NativeClientId {
  return value === NATIVE_CLIENT_ID || value === NATIVE_MOBILE_CLIENT_ID;
}

export function nativeClientName(clientId: unknown): string | null {
  if (clientId === NATIVE_CLIENT_ID) return NATIVE_CLIENT_NAME;
  if (clientId === NATIVE_MOBILE_CLIENT_ID) return NATIVE_MOBILE_CLIENT_NAME;
  return null;
}

export function nativeOAuthOrigin() {
  return (
    process.env.BETTER_AUTH_URL ||
    process.env.PUBLIC_ORIGIN ||
    "http://localhost:3000"
  ).replace(/\/$/u, "");
}

export const nativeOAuthIssuer = () => `${nativeOAuthOrigin()}/api/auth`;
export const nativeOAuthResource = () => `${nativeOAuthOrigin()}/api`;

export function validNativeDeviceName(name: unknown): name is string {
  return (
    typeof name === "string" && name.trim().length > 0 && name.length <= 80 && !/\p{Cc}/u.test(name)
  );
}

// Better Auth's Prisma adapter stores its `json` fields as serialized text.
export const nativeOAuthConfirmation = (keyThumbprint: string) =>
  JSON.stringify({ jkt: keyThumbprint });
