import urls from "./default-og-images.json";

/**
 * 言語別デフォルトOGP画像。子の openGraph は親を置き換えるため、
 * openGraph を持つページは画像もここから解決する。
 *
 * 画像と JSON は scripts/og-images.mjs が作る。SNS は画像を URL ごとに覚えて
 * 取り直さないので、URL には画像の内容から決まる値が付いている。
 */
export function defaultOgImages(lang: string) {
  return [
    {
      url: Object.hasOwn(urls, lang) ? urls[lang as keyof typeof urls] : urls.en,
      width: 2400,
      height: 1260,
      alt: "Beutl",
    },
  ];
}
