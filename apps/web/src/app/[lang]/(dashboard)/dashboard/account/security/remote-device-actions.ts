"use server";

import {
  deleteRemoteDevice,
  normalizeRemoteDeviceName,
  renameRemoteDevice as renameStoredRemoteDevice,
} from "@beutl/db";
import { getAuthoritativeSession } from "@/lib/auth-guard";

const FINGERPRINT = /^[A-Za-z0-9_-]{43}$/u;

// Forgets a published remote control device. The device appears again the next time it opens the relay, so this is
// not a revocation: a desktop stops trusting a phone only when its user removes it there.
export async function removeRemoteDevice(fingerprint: string) {
  const session = await getAuthoritativeSession();
  if (!session || !FINGERPRINT.test(fingerprint)) return { success: false };
  try {
    // Forgetting is idempotent: a device another tab already removed is still gone.
    await deleteRemoteDevice(session.user.id, fingerprint);
    return { success: true };
  } catch (error) {
    console.error("Remote device removal failed", error);
    return { success: false };
  }
}

// Renames a published device for this account. The desktop keeps using its own machine name on later connects; the
// chosen name wins in the account's lists.
export async function renameRemoteDevice(fingerprint: string, name: string) {
  const session = await getAuthoritativeSession();
  if (!session || !FINGERPRINT.test(fingerprint)) return { success: false };
  const normalized = normalizeRemoteDeviceName(name);
  if (!normalized) return { success: false };
  try {
    const device = await renameStoredRemoteDevice(session.user.id, fingerprint, normalized);
    if (!device) return { success: false };
    return { success: true, name: normalized };
  } catch (error) {
    console.error("Remote device rename failed", error);
    return { success: false };
  }
}
