import "server-only";
import { hasRecentPasskeyConfirmation, isRecentSignIn } from "@beutl/db";
import type { SafeSession } from "@/lib/auth-guard";

/**
 * Whether the account holder signed in recently, and just confirmed with a passkey if the account
 * has one. Access that outlives the session that grants it, such as an API key, needs more than a
 * session.
 */
export async function isRecentlyConfirmed(session: SafeSession): Promise<boolean> {
  const current = { userId: session.user.id, sessionId: session.session.id };
  return (await hasRecentPasskeyConfirmation(current)) && (await isRecentSignIn(current));
}
