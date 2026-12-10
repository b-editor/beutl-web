"use server";

import { deleteAllSettingsSyncDocuments, removeSettingsSyncEnvironment } from "@beutl/db";
import { authenticated } from "@/lib/auth-guard";
import { loadSettingsSyncOverview, type SettingsSyncActionResult } from "./settings-sync-overview";

// Runs a change for the signed-in user and answers with the data as it is
// afterwards: a change rewrites documents the list shows.
async function change(
  run: (userId: string) => Promise<boolean>,
): Promise<SettingsSyncActionResult> {
  try {
    const result = await authenticated(async (session): Promise<SettingsSyncActionResult> => {
      if (!(await run(session.user.id))) return { success: false };
      return { success: true, overview: await loadSettingsSyncOverview(session.user.id) };
    }, true);
    return "overview" in result ? result : { success: false };
  } catch (error) {
    console.error("Settings sync action failed", {
      type: error instanceof Error ? error.name : "unknown",
    });
    return { success: false };
  }
}

export async function removeEnvironment(id: string): Promise<SettingsSyncActionResult> {
  if (typeof id !== "string" || id.length === 0 || id.length > 100) return { success: false };
  return change(async (userId) => (await removeSettingsSyncEnvironment(userId, id)) === "removed");
}

export async function deleteAllSyncedData(): Promise<SettingsSyncActionResult> {
  return change(async (userId) => {
    await deleteAllSettingsSyncDocuments(userId);
    return true;
  });
}
