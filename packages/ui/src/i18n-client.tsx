"use client";

import { useEffect, type ReactNode } from "react";
import i18next from "i18next";
import { initReactI18next, useTranslation as useTranslationOrigin } from "react-i18next";
import { getOptions } from "@beutl/i18n/settings";

// No translations are bundled here: the layout passes the page's languages to
// I18nResources, so the browser does not download every language's JSON.
i18next.use(initReactI18next).init({
  ...getOptions(),
  resources: {},
  partialBundledLanguages: true,
});

type ClientResources = Record<string, Record<string, unknown>>;

/** Loads translations into the client i18next instance; bundles already present are kept. */
export function addClientResources(resources: ClientResources) {
  for (const [language, bundles] of Object.entries(resources)) {
    for (const [namespace, bundle] of Object.entries(bundles)) {
      if (!i18next.hasResourceBundle(language, namespace)) {
        i18next.addResourceBundle(language, namespace, bundle);
      }
    }
  }
}

/** Adds the translations the server picked for this page before its children render. */
export function I18nResources({
  resources,
  children,
}: {
  resources: ClientResources;
  children: ReactNode;
}) {
  addClientResources(resources);
  return children;
}

export function useTranslation(lang: string) {
  // A t fixed to the page's language renders that language from the first
  // (server) render on, instead of the default language until the effect runs.
  const { t, i18n } = useTranslationOrigin(undefined, { lng: lang });

  useEffect(() => {
    const shouldChangeLanguage = lang && lang !== i18n.resolvedLanguage;
    if (shouldChangeLanguage) {
      i18n.changeLanguage(lang);
    }
  }, [lang, i18n]);

  return { t, i18n };
}
