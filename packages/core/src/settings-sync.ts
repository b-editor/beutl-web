// Settings sync keeps a few named JSON documents per signed-in user. The
// desktop app merges them itself; the server stores each one with a revision
// and never interprets its content.

export const SETTINGS_SYNC_DOCUMENT_LIMIT = 16;
/** UTF-8 bytes of the stored `JSON.stringify(content)`. */
export const MAX_SETTINGS_SYNC_DOCUMENT_BYTES = 256 * 1024;
export const MAX_SETTINGS_SYNC_CLIENT_VERSION_LENGTH = 64;
// The Int column bounds a revision; a larger one can never match.
export const MAX_SETTINGS_SYNC_REVISION = 2_147_483_647;

const DOCUMENT_NAME = /^[a-z][a-z0-9-]{0,31}$/u;

export function isSettingsSyncDocumentName(value: unknown): value is string {
  return typeof value === "string" && DOCUMENT_NAME.test(value);
}
