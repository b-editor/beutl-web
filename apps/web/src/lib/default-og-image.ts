/**
 * 言語別デフォルトOGP画像。子の openGraph は親を置き換えるため、
 * openGraph を持つページは画像もここから解決する。
 */
export function defaultOgImages(lang: string) {
  return [
    {
      url: `/img/ogp-${lang === "ja" ? "ja" : "en"}.png`,
      width: 2400,
      height: 1260,
      alt: "Beutl",
    },
  ];
}
