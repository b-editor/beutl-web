import { resources } from "./resources";

type Bundles = Record<string, Record<string, unknown>>;

/**
 * The translations a page in `lang` hands to its client components: that language and, for a
 * language other than ja and en, English, which stands in for the keys it lacks. Client code
 * never imports every language's JSON, so the browser downloads only what the page reads.
 */
export function clientResources(lang: string, namespaces?: readonly string[]): Bundles {
  const languages = lang === "ja" || lang === "en" ? [lang] : [lang, "en"];
  const all = resources as unknown as Record<string, Record<string, unknown>>;
  const picked: Bundles = {};
  for (const language of languages) {
    const bundle = all[language];
    if (!bundle) continue;
    picked[language] = Object.fromEntries(
      Object.entries(bundle).filter(([ns]) => !namespaces || namespaces.includes(ns)),
    );
  }
  return picked;
}
