import "server-only";
import {
  parseSettingsSyncDocument,
  readSettingsSyncEnvironments,
  SETTINGS_SYNC_ENVIRONMENTS_DOCUMENT,
  type SettingsSyncEnvironment,
} from "@beutl/core";
import {
  getSettingsSyncDocument,
  listSettingsSyncDocuments,
  type SettingsSyncDocumentSummary,
} from "@beutl/db";

// The documents the dashboard has a label for, in the order it lists them,
// with the label's key under account:settingsSync.categories.
const CATEGORIES = new Map<string, string>([
  ["settings", "settings"],
  ["keymap", "keymap"],
  ["prompt-library", "promptLibrary"],
  ["color-palettes", "colorPalettes"],
  ["picker-pins", "pickerPins"],
  ["browser", "browser"],
  ["dock-layouts", "dockLayouts"],
  ["output-presets", "outputPresets"],
]);
// Every template is a document of its own; the list shows them as one row.
const TEMPLATE_PREFIX = "tpl-";

export type SettingsSyncRow = {
  /** A document name, or the template prefix for the templates together. */
  id: string;
  /** Null for a document without a label, which is listed by its name. */
  category: string | null;
  /** How many documents the row stands for. */
  count: number;
  size: number;
  /** ISO 8601, with the device, of the document that changed last. */
  updatedAt: string;
  deviceName: string | null;
};

export type SettingsSyncOverview = {
  /** False when the account has no synced document at all. */
  hasData: boolean;
  rows: SettingsSyncRow[];
  environments: SettingsSyncEnvironment[];
};

export type SettingsSyncActionResult =
  | { success: true; overview: SettingsSyncOverview }
  | { success: false };

function toRow(
  document: SettingsSyncDocumentSummary,
  id: string,
  category: string | null,
): SettingsSyncRow {
  return {
    id,
    category,
    count: 1,
    size: document.size,
    updatedAt: document.updatedAt.toISOString(),
    deviceName: document.deviceName,
  };
}

function toRows(documents: SettingsSyncDocumentSummary[]): SettingsSyncRow[] {
  const rows: SettingsSyncRow[] = [];
  for (const [name, category] of CATEGORIES) {
    const document = documents.find((candidate) => candidate.name === name);
    if (document) rows.push(toRow(document, name, category));
  }

  const templates = documents.filter(({ name }) => name.startsWith(TEMPLATE_PREFIX));
  if (templates.length > 0) {
    const latest = templates.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
    rows.push({
      ...toRow(latest, TEMPLATE_PREFIX, "templates"),
      count: templates.length,
      size: templates.reduce((total, { size }) => total + size, 0),
    });
  }

  for (const document of documents) {
    if (
      !CATEGORIES.has(document.name) &&
      !document.name.startsWith(TEMPLATE_PREFIX) &&
      document.name !== SETTINGS_SYNC_ENVIRONMENTS_DOCUMENT
    ) {
      rows.push(toRow(document, document.name, null));
    }
  }
  return rows;
}

/**
 * What the dashboard shows of a user's synced data. Only `environments` is
 * read for its content; one in a format this page does not know yields no
 * environment, without an error.
 */
export async function loadSettingsSyncOverview(userId: string): Promise<SettingsSyncOverview> {
  const documents = await listSettingsSyncDocuments(userId);
  const stored = documents.some(({ name }) => name === SETTINGS_SYNC_ENVIRONMENTS_DOCUMENT)
    ? await getSettingsSyncDocument(userId, SETTINGS_SYNC_ENVIRONMENTS_DOCUMENT)
    : null;
  const content = stored ? parseSettingsSyncDocument(stored.content) : null;
  return {
    hasData: documents.length > 0,
    rows: toRows(documents),
    environments: content ? readSettingsSyncEnvironments(content) : [],
  };
}
