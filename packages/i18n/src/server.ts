import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next/initReactI18next";
import { getOptions, defaultLanguage, AvailableLanguage } from "./settings";
import { resources } from "./resources";
import { z } from "zod";

// zod の検証メッセージの言語。zod に無い言語は英語にする。
const zodLocales: Record<string, () => Parameters<typeof z.config>[0]> = {
  ja: z.locales.ja,
  en: z.locales.en,
  "zh-CN": z.locales.zhCN,
  ko: z.locales.ko,
  es: z.locales.es,
  de: z.locales.de,
  fr: z.locales.fr,
  it: z.locales.it,
  pl: z.locales.pl,
  "pt-BR": z.locales.pt,
  ru: z.locales.ru,
  tr: z.locales.tr,
  vi: z.locales.vi,
};

const initI18next = async () => {
  const i18nInstance = createInstance();
  await i18nInstance.use(initReactI18next).init({
    ...getOptions(),
    resources,
  });
  return i18nInstance;
};

let sharedI18nPromise: Promise<ReturnType<typeof createInstance>> | null = null;

function getSharedI18next() {
  sharedI18nPromise ??= initI18next();
  return sharedI18nPromise;
}

export async function getTranslation(lang: AvailableLanguage = defaultLanguage) {
  const i18nextInstance = await getSharedI18next();
  const t = i18nextInstance.getFixedT(lang);
  const zodError = (zodLocales[lang] ?? z.locales.en)()?.localeError;

  return {
    t: t,
    i18n: i18nextInstance,
    z,
    zodError,
  };
}

export type Translator = Awaited<ReturnType<typeof getTranslation>>["t"];

export type Zod = typeof z;
