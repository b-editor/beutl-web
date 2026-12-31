import "server-only";
import { createHash } from "node:crypto";
import type { Metadata } from "next";
import { absoluteUrl } from "./site-origin";

/** カードの見た目を変えたら上げる。URL が変わり、SNS が画像を取り直す。 */
const DESIGN_VERSION = 1;

export const SOCIAL_CARD_SIZE = { width: 1200, height: 630 } as const;

/** 公開者のカードに並べるアイコンの数。 */
const PUBLISHER_ICONS = 5;

/** 画像はどれも `/api/contents/:id` のパス。 */
export interface SocialCard {
  lang: string;
  /** 題名の上に小さく置く語。 */
  label?: string;
  title: string;
  text: string;
  icon?: string;
  /** 題名の隣に大きく見せる画像。 */
  picture?: string;
  /** 下に並べるアイコン。 */
  icons?: string[];
}

/** `/api/og/:lang/:kind/:name` の `:kind`。対象のページのパスと同じ語を使う。 */
export type SocialCardKind = "store" | "packages" | "publishers";

export function packageCard(
  lang: string,
  pkg: {
    name: string;
    displayName?: string | null;
    shortDescription: string;
    iconFileUrl?: string | null;
    PackageScreenshot?: readonly { url: string }[];
  },
): SocialCard {
  return {
    lang,
    title: pkg.displayName || pkg.name,
    text: pkg.shortDescription,
    icon: pkg.iconFileUrl ?? undefined,
    picture: pkg.PackageScreenshot?.[0]?.url,
  };
}

export function sdkPackageCard(lang: string, title: string, description: string): SocialCard {
  return { lang, label: "Beutl SDK", title, text: description };
}

/** `count` は公開パッケージの数を書いた文。 */
export function publisherCard(
  lang: string,
  publisher: { displayName: string; items: readonly { iconFileUrl?: string }[] },
  count: string,
): SocialCard {
  return {
    lang,
    title: publisher.displayName,
    text: count,
    icons: publisher.items.flatMap((item) => item.iconFileUrl ?? []).slice(0, PUBLISHER_ICONS),
  };
}

/** カードに載る内容が 1 つでも変われば変わる。 */
export function socialCardVersion(card: SocialCard): string {
  return createHash("sha256")
    .update(JSON.stringify([DESIGN_VERSION, card]))
    .digest("hex")
    .slice(0, 16);
}

/**
 * `openGraph.images` に渡す値。SNS は画像を URL ごとに覚えて取り直さないので、内容から
 * 決まる値を付ける。`version` は、版を指定して開いた SDK パッケージのページの版。
 */
export function socialCardImages(
  kind: SocialCardKind,
  name: string,
  card: SocialCard,
  version?: string,
): NonNullable<Metadata["openGraph"]>["images"] {
  const path = `/api/og/${card.lang}/${kind}/${encodeURIComponent(name)}`;
  const query = new URLSearchParams({ ...(version && { version }), v: socialCardVersion(card) });
  return [
    {
      url: absoluteUrl(`${path}?${query}`),
      ...SOCIAL_CARD_SIZE,
      alt: card.title,
    },
  ];
}
