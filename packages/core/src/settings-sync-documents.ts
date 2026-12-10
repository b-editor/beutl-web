// What the dashboard reads and changes in two settings sync documents the
// desktop app writes. The store keeps a document as it was uploaded, so every
// member is checked before it is used.
//
//   environments: { "schema": 1, "environments": { "<id>": { "name", "os", "clientVersion", "registeredAt", "lastSyncAt" } } }
//   settings:     { "schema": 1, "values": { "<key>": { "default": value, "environments": { "<id>": value } } } }
//
// Members are looked up as own properties throughout: these objects come from
// JSON.parse, where a member named like an Object.prototype property is data.

export const SETTINGS_SYNC_SCHEMA = 1;
export const SETTINGS_SYNC_ENVIRONMENTS_DOCUMENT = "environments";
export const SETTINGS_SYNC_SETTINGS_DOCUMENT = "settings";

export type SettingsSyncDocumentContent = Record<string, unknown>;

export type SettingsSyncEnvironment = {
  id: string;
  name: string;
  os: string | null;
  clientVersion: string | null;
  /** ISO 8601. */
  lastSyncAt: string | null;
};

function isJsonObject(value: unknown): value is SettingsSyncDocumentContent {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function member(object: SettingsSyncDocumentContent, name: string): unknown {
  return Object.hasOwn(object, name) ? object[name] : undefined;
}

/**
 * The content of a stored document, or null when it is not in a format this
 * code knows. A document without a schema number counts as the current
 * format, as the desktop app reads it.
 */
export function parseSettingsSyncDocument(serialized: string): SettingsSyncDocumentContent | null {
  let content: unknown;
  try {
    content = JSON.parse(serialized);
  } catch {
    // Not JSON at all, which the caller treats as any other unknown format.
    return null;
  }
  if (!isJsonObject(content)) return null;
  const schema = member(content, "schema");
  if (schema === undefined || schema === null) return content;
  return typeof schema === "number" && schema <= SETTINGS_SYNC_SCHEMA ? content : null;
}

function readString(entry: SettingsSyncDocumentContent, name: string): string | null {
  const value = member(entry, name);
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readTime(entry: SettingsSyncDocumentContent, name: string): string | null {
  const value = readString(entry, name);
  if (value === null) return null;
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
}

/**
 * The environments in the content of an `environments` document, in the
 * document's order. An entry that is not an object is left out.
 */
export function readSettingsSyncEnvironments(
  content: SettingsSyncDocumentContent,
): SettingsSyncEnvironment[] {
  const environments = member(content, "environments");
  if (!isJsonObject(environments)) return [];
  return Object.entries(environments).flatMap(([id, entry]) =>
    isJsonObject(entry)
      ? [
          {
            id,
            name: readString(entry, "name") ?? id,
            os: readString(entry, "os"),
            clientVersion: readString(entry, "clientVersion"),
            lastSyncAt: readTime(entry, "lastSyncAt"),
          },
        ]
      : [],
  );
}

/**
 * Removes an environment's entry from the content of an `environments`
 * document, in place. False when the content has no such entry.
 */
export function removeSettingsSyncEnvironmentEntry(
  content: SettingsSyncDocumentContent,
  environmentId: string,
): boolean {
  const environments = member(content, "environments");
  if (!isJsonObject(environments) || !Object.hasOwn(environments, environmentId)) return false;
  delete environments[environmentId];
  return true;
}

/**
 * Removes an environment's own values from the content of a `settings`
 * document, in place, as the desktop app does when it removes an environment:
 * a key the removal leaves without any slot goes with them. False when the
 * environment has no value in the content.
 */
export function removeSettingsSyncEnvironmentValues(
  content: SettingsSyncDocumentContent,
  environmentId: string,
): boolean {
  const values = member(content, "values");
  if (!isJsonObject(values)) return false;
  let removed = false;
  for (const [key, slots] of Object.entries(values)) {
    if (!isJsonObject(slots)) continue;
    const own = member(slots, "environments");
    if (!isJsonObject(own) || !Object.hasOwn(own, environmentId)) continue;
    delete own[environmentId];
    if (Object.keys(own).length === 0) delete slots.environments;
    if (Object.keys(slots).length === 0) delete values[key];
    removed = true;
  }
  return removed;
}
