import { authClient } from "@/lib/auth-client";

/**
 * Signs in again with a passkey of the same account. The server reads the confirmation from the
 * session that this creates; false means that the prompt failed, was cancelled, or used the
 * passkey of another account.
 */
export async function confirmWithPasskey(userId: string): Promise<boolean> {
  try {
    const result = await authClient.signIn.passkey();
    return !result.error && result.data?.user.id === userId;
  } catch {
    // A cancelled prompt leaves the pending action unconfirmed, and its caller says so.
    return false;
  }
}
