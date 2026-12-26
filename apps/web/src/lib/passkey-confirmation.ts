import { authClient } from "@/lib/auth-client";

/**
 * Signs in again with a passkey of the same account. The server reads the confirmation from the
 * session that this creates; false means that the prompt failed, was cancelled, or used the
 * passkey of another account. That last one has already signed the browser in to the other
 * account, so the page reloads instead of acting on it while it shows the first account.
 */
export async function confirmWithPasskey(userId: string): Promise<boolean> {
  try {
    const result = await authClient.signIn.passkey();
    if (result.error || !result.data) return false;
    if (result.data.user.id === userId) return true;
    location.reload();
    return false;
  } catch {
    // A cancelled prompt leaves the pending action unconfirmed, and its caller says so.
    return false;
  }
}
