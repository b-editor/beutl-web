// 全 locale JSON を静的 import した resource map。
// i18next-resources-to-backend の動的 import (import(`./locales/${lang}/${ns}.json`)) は
// Cloudflare Workers バンドラで解決不能なため、静的 import に置換する。
// ja と en 以外は admin を持たず、settings.ts の fallbackLng で英語に落ちる。
import ja_account from "./locales/ja/account.json";
import ja_admin from "./locales/ja/admin.json";
import ja_apiErrors from "./locales/ja/api-errors.json";
import ja_auth from "./locales/ja/auth.json";
import ja_dashboard from "./locales/ja/dashboard.json";
import ja_developer from "./locales/ja/developer.json";
import ja_feedback from "./locales/ja/feedback.json";
import ja_landing from "./locales/ja/landing.json";
import ja_main from "./locales/ja/main.json";
import ja_preview from "./locales/ja/preview.json";
import ja_storage from "./locales/ja/storage.json";
import ja_store from "./locales/ja/store.json";
import ja_translation from "./locales/ja/translation.json";
import en_account from "./locales/en/account.json";
import en_admin from "./locales/en/admin.json";
import en_apiErrors from "./locales/en/api-errors.json";
import en_auth from "./locales/en/auth.json";
import en_dashboard from "./locales/en/dashboard.json";
import en_developer from "./locales/en/developer.json";
import en_feedback from "./locales/en/feedback.json";
import en_landing from "./locales/en/landing.json";
import en_main from "./locales/en/main.json";
import en_preview from "./locales/en/preview.json";
import en_storage from "./locales/en/storage.json";
import en_store from "./locales/en/store.json";
import en_translation from "./locales/en/translation.json";
import zhCN_account from "./locales/zh-CN/account.json";
import zhCN_apiErrors from "./locales/zh-CN/api-errors.json";
import zhCN_auth from "./locales/zh-CN/auth.json";
import zhCN_dashboard from "./locales/zh-CN/dashboard.json";
import zhCN_developer from "./locales/zh-CN/developer.json";
import zhCN_feedback from "./locales/zh-CN/feedback.json";
import zhCN_landing from "./locales/zh-CN/landing.json";
import zhCN_main from "./locales/zh-CN/main.json";
import zhCN_preview from "./locales/zh-CN/preview.json";
import zhCN_storage from "./locales/zh-CN/storage.json";
import zhCN_store from "./locales/zh-CN/store.json";
import zhCN_translation from "./locales/zh-CN/translation.json";
import ko_account from "./locales/ko/account.json";
import ko_apiErrors from "./locales/ko/api-errors.json";
import ko_auth from "./locales/ko/auth.json";
import ko_dashboard from "./locales/ko/dashboard.json";
import ko_developer from "./locales/ko/developer.json";
import ko_feedback from "./locales/ko/feedback.json";
import ko_landing from "./locales/ko/landing.json";
import ko_main from "./locales/ko/main.json";
import ko_preview from "./locales/ko/preview.json";
import ko_storage from "./locales/ko/storage.json";
import ko_store from "./locales/ko/store.json";
import ko_translation from "./locales/ko/translation.json";
import es_account from "./locales/es/account.json";
import es_apiErrors from "./locales/es/api-errors.json";
import es_auth from "./locales/es/auth.json";
import es_dashboard from "./locales/es/dashboard.json";
import es_developer from "./locales/es/developer.json";
import es_feedback from "./locales/es/feedback.json";
import es_landing from "./locales/es/landing.json";
import es_main from "./locales/es/main.json";
import es_preview from "./locales/es/preview.json";
import es_storage from "./locales/es/storage.json";
import es_store from "./locales/es/store.json";
import es_translation from "./locales/es/translation.json";
import de_account from "./locales/de/account.json";
import de_apiErrors from "./locales/de/api-errors.json";
import de_auth from "./locales/de/auth.json";
import de_dashboard from "./locales/de/dashboard.json";
import de_developer from "./locales/de/developer.json";
import de_feedback from "./locales/de/feedback.json";
import de_landing from "./locales/de/landing.json";
import de_main from "./locales/de/main.json";
import de_preview from "./locales/de/preview.json";
import de_storage from "./locales/de/storage.json";
import de_store from "./locales/de/store.json";
import de_translation from "./locales/de/translation.json";
import fr_account from "./locales/fr/account.json";
import fr_apiErrors from "./locales/fr/api-errors.json";
import fr_auth from "./locales/fr/auth.json";
import fr_dashboard from "./locales/fr/dashboard.json";
import fr_developer from "./locales/fr/developer.json";
import fr_feedback from "./locales/fr/feedback.json";
import fr_landing from "./locales/fr/landing.json";
import fr_main from "./locales/fr/main.json";
import fr_preview from "./locales/fr/preview.json";
import fr_storage from "./locales/fr/storage.json";
import fr_store from "./locales/fr/store.json";
import fr_translation from "./locales/fr/translation.json";
import it_account from "./locales/it/account.json";
import it_apiErrors from "./locales/it/api-errors.json";
import it_auth from "./locales/it/auth.json";
import it_dashboard from "./locales/it/dashboard.json";
import it_developer from "./locales/it/developer.json";
import it_feedback from "./locales/it/feedback.json";
import it_landing from "./locales/it/landing.json";
import it_main from "./locales/it/main.json";
import it_preview from "./locales/it/preview.json";
import it_storage from "./locales/it/storage.json";
import it_store from "./locales/it/store.json";
import it_translation from "./locales/it/translation.json";
import pl_account from "./locales/pl/account.json";
import pl_apiErrors from "./locales/pl/api-errors.json";
import pl_auth from "./locales/pl/auth.json";
import pl_dashboard from "./locales/pl/dashboard.json";
import pl_developer from "./locales/pl/developer.json";
import pl_feedback from "./locales/pl/feedback.json";
import pl_landing from "./locales/pl/landing.json";
import pl_main from "./locales/pl/main.json";
import pl_preview from "./locales/pl/preview.json";
import pl_storage from "./locales/pl/storage.json";
import pl_store from "./locales/pl/store.json";
import pl_translation from "./locales/pl/translation.json";
import ptBR_account from "./locales/pt-BR/account.json";
import ptBR_apiErrors from "./locales/pt-BR/api-errors.json";
import ptBR_auth from "./locales/pt-BR/auth.json";
import ptBR_dashboard from "./locales/pt-BR/dashboard.json";
import ptBR_developer from "./locales/pt-BR/developer.json";
import ptBR_feedback from "./locales/pt-BR/feedback.json";
import ptBR_landing from "./locales/pt-BR/landing.json";
import ptBR_main from "./locales/pt-BR/main.json";
import ptBR_preview from "./locales/pt-BR/preview.json";
import ptBR_storage from "./locales/pt-BR/storage.json";
import ptBR_store from "./locales/pt-BR/store.json";
import ptBR_translation from "./locales/pt-BR/translation.json";
import ru_account from "./locales/ru/account.json";
import ru_apiErrors from "./locales/ru/api-errors.json";
import ru_auth from "./locales/ru/auth.json";
import ru_dashboard from "./locales/ru/dashboard.json";
import ru_developer from "./locales/ru/developer.json";
import ru_feedback from "./locales/ru/feedback.json";
import ru_landing from "./locales/ru/landing.json";
import ru_main from "./locales/ru/main.json";
import ru_preview from "./locales/ru/preview.json";
import ru_storage from "./locales/ru/storage.json";
import ru_store from "./locales/ru/store.json";
import ru_translation from "./locales/ru/translation.json";
import tr_account from "./locales/tr/account.json";
import tr_apiErrors from "./locales/tr/api-errors.json";
import tr_auth from "./locales/tr/auth.json";
import tr_dashboard from "./locales/tr/dashboard.json";
import tr_developer from "./locales/tr/developer.json";
import tr_feedback from "./locales/tr/feedback.json";
import tr_landing from "./locales/tr/landing.json";
import tr_main from "./locales/tr/main.json";
import tr_preview from "./locales/tr/preview.json";
import tr_storage from "./locales/tr/storage.json";
import tr_store from "./locales/tr/store.json";
import tr_translation from "./locales/tr/translation.json";
import vi_account from "./locales/vi/account.json";
import vi_apiErrors from "./locales/vi/api-errors.json";
import vi_auth from "./locales/vi/auth.json";
import vi_dashboard from "./locales/vi/dashboard.json";
import vi_developer from "./locales/vi/developer.json";
import vi_feedback from "./locales/vi/feedback.json";
import vi_landing from "./locales/vi/landing.json";
import vi_main from "./locales/vi/main.json";
import vi_preview from "./locales/vi/preview.json";
import vi_storage from "./locales/vi/storage.json";
import vi_store from "./locales/vi/store.json";
import vi_translation from "./locales/vi/translation.json";

export const resources = {
  ja: {
    account: ja_account,
    admin: ja_admin,
    "api-errors": ja_apiErrors,
    auth: ja_auth,
    dashboard: ja_dashboard,
    developer: ja_developer,
    feedback: ja_feedback,
    landing: ja_landing,
    main: ja_main,
    preview: ja_preview,
    storage: ja_storage,
    store: ja_store,
    translation: ja_translation,
  },
  en: {
    account: en_account,
    admin: en_admin,
    "api-errors": en_apiErrors,
    auth: en_auth,
    dashboard: en_dashboard,
    developer: en_developer,
    feedback: en_feedback,
    landing: en_landing,
    main: en_main,
    preview: en_preview,
    storage: en_storage,
    store: en_store,
    translation: en_translation,
  },
  "zh-CN": {
    account: zhCN_account,
    "api-errors": zhCN_apiErrors,
    auth: zhCN_auth,
    dashboard: zhCN_dashboard,
    developer: zhCN_developer,
    feedback: zhCN_feedback,
    landing: zhCN_landing,
    main: zhCN_main,
    preview: zhCN_preview,
    storage: zhCN_storage,
    store: zhCN_store,
    translation: zhCN_translation,
  },
  ko: {
    account: ko_account,
    "api-errors": ko_apiErrors,
    auth: ko_auth,
    dashboard: ko_dashboard,
    developer: ko_developer,
    feedback: ko_feedback,
    landing: ko_landing,
    main: ko_main,
    preview: ko_preview,
    storage: ko_storage,
    store: ko_store,
    translation: ko_translation,
  },
  es: {
    account: es_account,
    "api-errors": es_apiErrors,
    auth: es_auth,
    dashboard: es_dashboard,
    developer: es_developer,
    feedback: es_feedback,
    landing: es_landing,
    main: es_main,
    preview: es_preview,
    storage: es_storage,
    store: es_store,
    translation: es_translation,
  },
  de: {
    account: de_account,
    "api-errors": de_apiErrors,
    auth: de_auth,
    dashboard: de_dashboard,
    developer: de_developer,
    feedback: de_feedback,
    landing: de_landing,
    main: de_main,
    preview: de_preview,
    storage: de_storage,
    store: de_store,
    translation: de_translation,
  },
  fr: {
    account: fr_account,
    "api-errors": fr_apiErrors,
    auth: fr_auth,
    dashboard: fr_dashboard,
    developer: fr_developer,
    feedback: fr_feedback,
    landing: fr_landing,
    main: fr_main,
    preview: fr_preview,
    storage: fr_storage,
    store: fr_store,
    translation: fr_translation,
  },
  it: {
    account: it_account,
    "api-errors": it_apiErrors,
    auth: it_auth,
    dashboard: it_dashboard,
    developer: it_developer,
    feedback: it_feedback,
    landing: it_landing,
    main: it_main,
    preview: it_preview,
    storage: it_storage,
    store: it_store,
    translation: it_translation,
  },
  pl: {
    account: pl_account,
    "api-errors": pl_apiErrors,
    auth: pl_auth,
    dashboard: pl_dashboard,
    developer: pl_developer,
    feedback: pl_feedback,
    landing: pl_landing,
    main: pl_main,
    preview: pl_preview,
    storage: pl_storage,
    store: pl_store,
    translation: pl_translation,
  },
  "pt-BR": {
    account: ptBR_account,
    "api-errors": ptBR_apiErrors,
    auth: ptBR_auth,
    dashboard: ptBR_dashboard,
    developer: ptBR_developer,
    feedback: ptBR_feedback,
    landing: ptBR_landing,
    main: ptBR_main,
    preview: ptBR_preview,
    storage: ptBR_storage,
    store: ptBR_store,
    translation: ptBR_translation,
  },
  ru: {
    account: ru_account,
    "api-errors": ru_apiErrors,
    auth: ru_auth,
    dashboard: ru_dashboard,
    developer: ru_developer,
    feedback: ru_feedback,
    landing: ru_landing,
    main: ru_main,
    preview: ru_preview,
    storage: ru_storage,
    store: ru_store,
    translation: ru_translation,
  },
  tr: {
    account: tr_account,
    "api-errors": tr_apiErrors,
    auth: tr_auth,
    dashboard: tr_dashboard,
    developer: tr_developer,
    feedback: tr_feedback,
    landing: tr_landing,
    main: tr_main,
    preview: tr_preview,
    storage: tr_storage,
    store: tr_store,
    translation: tr_translation,
  },
  vi: {
    account: vi_account,
    "api-errors": vi_apiErrors,
    auth: vi_auth,
    dashboard: vi_dashboard,
    developer: vi_developer,
    feedback: vi_feedback,
    landing: vi_landing,
    main: vi_main,
    preview: vi_preview,
    storage: vi_storage,
    store: vi_store,
    translation: vi_translation,
  },
} as const;
