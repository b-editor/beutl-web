import {
  parseSettingsSyncDocument,
  removeSettingsSyncEnvironmentEntry,
  removeSettingsSyncEnvironmentValues,
  SETTINGS_SYNC_ENVIRONMENTS_DOCUMENT,
  SETTINGS_SYNC_SETTINGS_DOCUMENT,
  type SettingsSyncDocumentContent,
} from "@beutl/core";
import { getSettingsSyncDocument, putSettingsSyncDocumentWithRevision } from "./settings-sync";

// As many as the desktop app makes for the same change.
const MAX_CONFLICT_RETRIES = 3;

/**
 * - `removed`: the environment is in neither document now.
 * - `unsupported`: `environments` is in a format this code does not know;
 *   nothing was written.
 * - `conflict`: a document kept changing. The removal may have stopped
 *   halfway; calling again finishes it.
 */
export type SettingsSyncEnvironmentRemoval = "removed" | "unsupported" | "conflict";

type DocumentUpdate = "missing" | "unsupported" | "unchanged" | "written" | "conflict";

// Writes a document only when it exists, is in a known format and the change
// changes it. A write that loses to another one starts over from the content
// that won.
async function updateDocument(
  userId: string,
  name: string,
  change: (content: SettingsSyncDocumentContent) => boolean,
): Promise<DocumentUpdate> {
  for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
    const document = await getSettingsSyncDocument(userId, name);
    if (!document) return "missing";
    const content = parseSettingsSyncDocument(document.content);
    if (!content) return "unsupported";
    if (!change(content)) return "unchanged";
    const serialized = JSON.stringify(content);
    const result = await putSettingsSyncDocumentWithRevision({
      userId,
      name,
      baseRevision: document.revision,
      content: serialized,
      size: new TextEncoder().encode(serialized).byteLength,
      // The metadata describes the latest write, which no device made.
      deviceName: null,
      clientVersion: null,
    });
    if (result.status === "written") return "written";
  }
  return "conflict";
}

/**
 * Removes an environment from a user's synced data as the desktop app does:
 * its entry in `environments`, then its own values in `settings`, each with
 * the revision compare-and-set. A missing document is not an error.
 */
export async function removeSettingsSyncEnvironment(
  userId: string,
  environmentId: string,
): Promise<SettingsSyncEnvironmentRemoval> {
  // The entry goes first: without it that environment stops syncing, and a
  // failure after this point leaves only values nothing reads.
  const entry = await updateDocument(userId, SETTINGS_SYNC_ENVIRONMENTS_DOCUMENT, (content) =>
    removeSettingsSyncEnvironmentEntry(content, environmentId),
  );
  if (entry === "unsupported" || entry === "conflict") return entry;

  // The values go even when the entry was already gone, so that calling again
  // finishes a removal that stopped here.
  const values = await updateDocument(userId, SETTINGS_SYNC_SETTINGS_DOCUMENT, (content) =>
    removeSettingsSyncEnvironmentValues(content, environmentId),
  );
  // A `settings` document in an unknown format stays as it is: nothing reads
  // the values of an environment that is not listed.
  return values === "conflict" ? "conflict" : "removed";
}
