import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vite-plus/test";
import { availableLanguages } from "@beutl/i18n/settings";

// A key present in only one locale renders as the raw key for that language,
// which is easy to miss when a screen is only ever checked in one locale.
// Key segments can themselves contain dots (operation names), so entries are
// collected as pairs rather than reconstructed from a joined path.
function flattenEntries(value: unknown, prefix = ""): [string, unknown][] {
  if (typeof value !== "object" || value === null) {
    return [[prefix, value]];
  }
  return Object.entries(value).flatMap(([key, child]) =>
    flattenEntries(child, prefix === "" ? key : `${prefix}.${key}`),
  );
}

const localesUrl = new URL("../../packages/i18n/src/locales/", import.meta.url);
// ja and en carry every namespace. The other languages leave out the staff-only
// admin namespace, which falls back to English.
const COMPLETE_LOCALES = ["ja", "en"] as const;
const PARTIAL_NAMESPACES_SKIPPED = ["admin.json"];
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

async function readNamespace(locale: string, namespace: string) {
  const url = new URL(`${locale}/${namespace}`, localesUrl);
  return JSON.parse(await readFile(url, "utf8")) as unknown;
}

const namespaces = (await readdir(new URL("ja/", localesUrl))).filter((name) =>
  name.endsWith(".json"),
);

function namespacesOf(locale: string): string[] {
  return (COMPLETE_LOCALES as readonly string[]).includes(locale)
    ? namespaces
    : namespaces.filter((name) => !PARTIAL_NAMESPACES_SKIPPED.includes(name));
}

// The keys a locale must define: English's keys, with each plural group spelled
// in the plural categories the locale's own grammar uses (ru needs _few and
// _many, zh-CN only _other).
function expectedKeys(english: string[], locale: string): string[] {
  const groups = new Set(
    english.filter((key) => PLURAL_SUFFIX.test(key)).map((key) => key.replace(PLURAL_SUFFIX, "")),
  );
  const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  const keys = new Set<string>();
  for (const key of english) {
    const base = key.replace(PLURAL_SUFFIX, "");
    if (PLURAL_SUFFIX.test(key) && groups.has(base)) {
      for (const category of categories) keys.add(`${base}_${category}`);
    } else {
      keys.add(key);
    }
  }
  return [...keys].sort();
}

const keysOf = (resource: unknown) =>
  flattenEntries(resource)
    .map(([key]) => key)
    .sort();

describe("translations", () => {
  it("ships a folder for every supported language and nothing else", async () => {
    const folders = (await readdir(localesUrl, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(folders).toEqual([...availableLanguages].sort());
  });

  it.each(availableLanguages)("ships the expected namespaces: %s", async (locale) => {
    const found = (await readdir(new URL(`${locale}/`, localesUrl)))
      .filter((name) => name.endsWith(".json"))
      .sort();
    expect(found, `${locale} namespaces`).toEqual([...namespacesOf(locale)].sort());
  });

  it.each(namespaces)("defines the same keys in ja and en: %s", async (namespace) => {
    const [ja, en] = await Promise.all([
      readNamespace("ja", namespace),
      readNamespace("en", namespace),
    ]);
    expect(keysOf(ja)).toEqual(keysOf(en));
  });

  it.each(
    availableLanguages.filter(
      (locale) => !(COMPLETE_LOCALES as readonly string[]).includes(locale),
    ),
  )("defines English's keys, in its own plural forms: %s", async (locale) => {
    for (const namespace of namespacesOf(locale)) {
      const english = keysOf(await readNamespace("en", namespace));
      expect(keysOf(await readNamespace(locale, namespace)), `${locale}/${namespace}`).toEqual(
        expectedKeys(english, locale),
      );
    }
  });

  it.each(availableLanguages)("leaves no empty translation behind: %s", async (locale) => {
    for (const namespace of namespacesOf(locale)) {
      const empty = flattenEntries(await readNamespace(locale, namespace))
        .filter(([, value]) => typeof value !== "string" || value.trim().length === 0)
        .map(([key]) => key);
      expect(empty, `${locale}/${namespace} has empty translations`).toEqual([]);
    }
  });
});
