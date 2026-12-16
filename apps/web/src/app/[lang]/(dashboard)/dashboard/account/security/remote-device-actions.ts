"use server";

import { deleteRemoteDevice } from "@beutl/db";
import { getAuthoritativeSession } from "@/lib/auth-guard";

// Forgets a published remote control device. The device appears again the next time it opens the relay, so this is
// not a revocation: a desktop stops trusting a phone only when its user removes it there.
export async function removeRemoteDevice(fingerprint: string) {
  const session = await getAuthoritativeSession();
  if (!session || !/^[A-Za-z0-9_-]{43}$/u.test(fingerprint)) return { success: false };
  try {
    // Forgetting is idempotent: a device another tab already removed is still gone.
    await deleteRemoteDevice(session.user.id, fingerprint);
    return { success: true };
  } catch (error) {
    console.error("Remote device removal failed", error);
    return { success: false };
  }
}
