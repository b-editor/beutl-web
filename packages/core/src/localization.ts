// パッケージ/リリースの説明文のローカライズ。
//
// 原文は Package / Release の列そのままで、翻訳は言語ごとの行に入る。行が
// 無い言語・空のフィールドは英語の行、それも無ければ原文を表示する。ここは
// 純粋関数だけを置き、DB の形 (Prisma の型) には依存しない。

export type LocalizedTranslation = {
  lang: string;
  displayName?: string | null;
  shortDescription?: string | null;
  description?: string | null;
};

/**
 * 表示言語で使う翻訳行の言語。先にあるものほど優先する。
 *
 * 画面の文言 (@beutl/i18n の fallbackLng) と同じく、訳の無い言語には英語を見せる。
 * 原文は言語を記録していないが日本語で書かれていることが多く、ドイツ語や韓国語の
 * 画面にそのまま出すと、英語の行があっても読めない文になる。
 */
export function translationLanguages(lang: string): string[] {
  // 空文字は「言語を選んでいない (原文を見る)」。
  return lang === "" || lang === "ja" || lang === "en" ? [lang] : [lang, "en"];
}

/** 表示言語に対応する翻訳行。無ければ undefined。 */
export function pickTranslation<T extends { lang: string }>(
  translations: readonly T[] | null | undefined,
  lang: string,
): T | undefined {
  return translations?.find((translation) => translation.lang === lang);
}

/** 空でない最初の翻訳を返す。どの言語にも無ければ原文を返す。 */
function resolveLocalizedText(
  translations: readonly LocalizedTranslation[] | null | undefined,
  lang: string,
  field: "displayName" | "shortDescription" | "description",
  original: string | null | undefined,
): string {
  for (const language of translationLanguages(lang)) {
    const translated = pickTranslation(translations, language)?.[field];
    if (translated?.trim()) return translated;
  }
  return original ?? "";
}

type PackageTextSource = {
  displayName: string | null;
  shortDescription: string;
  /** translationLanguages で絞った翻訳行。select していない呼び出し元では undefined。 */
  PackageTranslation?: readonly LocalizedTranslation[] | null;
};

/** パッケージ名。識別子 (name) は翻訳せず、表示名だけを切り替える。 */
export function localizedDisplayName(pkg: PackageTextSource, lang: string): string {
  return resolveLocalizedText(pkg.PackageTranslation, lang, "displayName", pkg.displayName);
}

export function localizedShortDescription(pkg: PackageTextSource, lang: string): string {
  return resolveLocalizedText(
    pkg.PackageTranslation,
    lang,
    "shortDescription",
    pkg.shortDescription,
  );
}

export function localizedPackageText(
  pkg: PackageTextSource & { description: string },
  lang: string,
) {
  return {
    displayName: localizedDisplayName(pkg, lang),
    shortDescription: localizedShortDescription(pkg, lang),
    description: resolveLocalizedText(pkg.PackageTranslation, lang, "description", pkg.description),
  };
}

type ReleaseTextSource = {
  description: string;
  ReleaseTranslation?: readonly LocalizedTranslation[] | null;
};

export function localizedReleaseDescription(release: ReleaseTextSource, lang: string): string {
  return resolveLocalizedText(release.ReleaseTranslation, lang, "description", release.description);
}
