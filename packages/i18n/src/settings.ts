export const defaultLanguage = "ja";
// 日本語以外で訳が無いときに、代わりに見せる言語。対応していない言語の閲覧者を検索
// エンジンが案内する先 (hreflang の x-default) にも使う。
export const fallbackLanguage = "en";
// Beutl のデスクトップ UI と同じ言語。ja と en 以外は管理画面 (admin) の訳を持たず、
// 訳のないキーは英語で表示する。
export const availableLanguages = [
  defaultLanguage,
  "en",
  "zh-CN",
  "ko",
  "es",
  "de",
  "fr",
  "it",
  "pl",
  "pt-BR",
  "ru",
  "tr",
  "vi",
];
export type AvailableLanguage = (typeof availableLanguages)[number];

// 言語の切り替えに出す、それぞれの言語での名前。
export const nativeLanguageNames: Record<string, string> = {
  ja: "日本語",
  en: "English",
  "zh-CN": "简体中文",
  ko: "한국어",
  es: "Español",
  de: "Deutsch",
  fr: "Français",
  it: "Italiano",
  pl: "Polski",
  "pt-BR": "Português (Brasil)",
  ru: "Русский",
  tr: "Türkçe",
  vi: "Tiếng Việt",
};

// /[lang] は任意の文字列に一致するため、パス先頭のセグメントが言語である保証は
// ルート側で確かめるしかない。未対応の値をそのまま描画すると、i18next は既定
// 言語へ落ちて何事もないように見える一方、Intl は不正なロケールとして例外を
// 投げるため、画面ごとに現れ方の違う壊れ方をする。
export function isAvailableLanguage(value: string): boolean {
  return availableLanguages.includes(value);
}

export const namespaces = [
  "translation",
  "main",
  "landing",
  "store",
  "storage",
  "account",
  "auth",
  "api-errors",
  "feedback",
  "developer",
  "dashboard",
  "admin",
  "preview",
];

export function getOptions(lng = defaultLanguage) {
  return {
    lng,
    defaultNS: "translation",
    // ja と en はすべてのキーを持つ。ほかの言語で訳のないキーは、既定言語の日本語では
    // なく英語で出す。
    fallbackLng: {
      ja: [],
      en: [defaultLanguage],
      default: [fallbackLanguage, defaultLanguage],
    },
    fallbackNS: namespaces[0],
    ns: namespaces,
    supportedLngs: availableLanguages,
  };
}
