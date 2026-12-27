// ストレージ / ライブラリ / 開発者向け / アカウント設定を /dashboard 配下へ移した
// ときの旧 URL 互換。契約テストから読めるよう、副作用のない純データとして持つ。
//
// 特に /account/manage/email と /account/manage/personal-data/handle は送信済みの
// 確認メールに埋まっている。ConfirmationToken.expires を過ぎるまで外さないこと。
// AI プランの画面はもう無いが、2.0.0-preview.23 までの Beutl は「プランを見る」で
// /account/manage/ai-plan を開く。請求ページへ送る。
// path-to-regexp のグループに渡す言語の選択肢。packages/i18n/src/settings.ts の
// availableLanguages と同じ並び (locale-routing の契約テストが一致を確かめる)。
export const LANGUAGE_PATTERN = "ja|en|zh-CN|ko|es|de|fr|it|pl|pt-BR|ru|tr|vi";

const MOVED = [
  ["/storage/:path*", "/dashboard/storage/:path*"],
  ["/library/:path*", "/dashboard/library/:path*"],
  ["/developer/:path*", "/dashboard/developer/:path*"],
  ["/dashboard/account/ai-plan", "/dashboard/account/billing"],
  // プロフィールは公開者としての情報なので、開発者コンソールへ移した。
  ["/dashboard/account/profile", "/dashboard/developer/profile"],
  ["/account/manage/:path*", "/dashboard/account/:path*"],
];

/**
 * @returns {{ source: string, destination: string, permanent: boolean }[]}
 */
export function dashboardRedirects() {
  // redirects() は localeMiddleware より先に走る (OpenNext の routingHandler も
  // handleRedirects → handleMiddleware の順)。既定ロケール (ja) は rewrite なので
  // 接頭辞なしで届き、それ以外は接頭辞付きで届くため、両方を明示的に列挙する。
  //
  // permanent: false (307) にしてある。ダッシュボード配下は認証必須で SEO 価値が
  // なく、308 をブラウザにキャッシュさせると一回性 URL の挙動を後から変えられない。
  return MOVED.flatMap(([source, destination]) => [
    { source, destination, permanent: false },
    {
      source: `/:lang(${LANGUAGE_PATTERN})${source}`,
      destination: `/:lang${destination}`,
      permanent: false,
    },
  ]);
}
