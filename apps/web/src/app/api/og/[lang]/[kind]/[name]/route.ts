import { InvalidNugetIdentityError, normalizeNugetId, normalizeNugetVersion } from "@beutl/core";
import { getTranslation, isAvailableLanguage } from "@beutl/i18n";
import { getCloudflareContext } from "@beutl/next/cloudflare-context";
import { retrievePublisher } from "@/app/[lang]/(store)/publishers/[name]/actions";
import { withOwnDb } from "@/lib/db/with-own-db";
import { defaultOgImages } from "@/lib/default-og-image";
import { getSdkPackage, sdkPackageSummary } from "@/lib/sdk-package";
import { absoluteUrl } from "@/lib/site-origin";
import {
  packageCard,
  publisherCard,
  sdkPackageCard,
  type SocialCard,
  type SocialCardKind,
  socialCardVersion,
} from "@/lib/social-card";
import { renderSocialCard } from "@/lib/social-card-image";
import { retrievePackage } from "@/lib/store-utils";

type CardLoader = (
  name: string,
  lang: string,
  /** 版を指定して開いた SDK パッケージのページの版。 */
  version?: string,
) => Promise<SocialCard | null>;

// ページの generateMetadata と同じ内容を引く。載せる文を URL で受け取ると、だれでも
// このサイトの画像として好きな文を出せてしまう。
const loaders: Record<SocialCardKind, CardLoader> = {
  async store(name, lang) {
    const pkg = await retrievePackage(name, lang);
    return pkg && packageCard(lang, pkg);
  },
  async packages(name, lang, version) {
    try {
      normalizeNugetId(name);
      if (version) normalizeNugetVersion(version);
    } catch (error) {
      if (error instanceof InvalidNugetIdentityError) return null;
      throw error;
    }
    const detail = await getSdkPackage(name, version);
    if (!detail) return null;
    const { t } = await getTranslation(lang);
    const { title, description } = sdkPackageSummary(detail, t);
    return sdkPackageCard(lang, title, description);
  },
  async publishers(name, lang) {
    const publisher = await retrievePublisher(name, lang);
    if (!publisher) return null;
    const { t } = await getTranslation(lang);
    const count = t("store:publisherPackageCount", { count: publisher.items.length });
    return publisherCard(lang, publisher, count);
  },
};

const CACHE_NAME = "beutl-social-cards-v1";
const CARD_SECONDS = 7 * 24 * 60 * 60;
// 載せるはずの画像が欠けたカード。変換の上限が明けたら描き直す。
const INCOMPLETE_CARD_SECONDS = 5 * 60;

/** 描いた画像の置き場。Worker の外 (テスト、手元の Node) には無い。 */
async function openCardCache(origin: string, version: string) {
  let waitUntil: (task: Promise<unknown>) => void;
  let cache: Cache;
  try {
    const { ctx } = getCloudflareContext();
    waitUntil = ctx.waitUntil.bind(ctx);
    cache = await caches.open(CACHE_NAME);
  } catch {
    // キャッシュは無くてもよい。毎回描く。
    return null;
  }
  // リクエストの URL ではなく内容で引く。`?v=` を変えて描き直させることはできない。
  const key = new Request(new URL(`/__beutl_social_card/${version}`, origin));
  return {
    async match() {
      try {
        return await cache.match(key);
      } catch (error) {
        console.error("Failed to read a cached social card", error);
        return undefined;
      }
    },
    put(bytes: ArrayBuffer, seconds: number) {
      const copy = cardResponse(bytes, seconds);
      waitUntil(
        cache.put(key, copy).catch((error: unknown) => {
          console.error("Failed to cache a social card", error);
        }),
      );
    },
  };
}

function cardResponse(body: BodyInit | null, seconds: number) {
  return new Response(body, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": `public, max-age=${seconds}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function serveCard(
  { url }: Request,
  { lang, kind, name }: { lang: string; kind: string; name: string },
): Promise<Response> {
  const { origin, searchParams } = new URL(url);
  const load = Object.hasOwn(loaders, kind) ? loaders[kind as SocialCardKind] : null;
  const card =
    load && isAvailableLanguage(lang)
      ? await load(name, lang, searchParams.get("version") ?? undefined)
      : null;
  if (!card) return new Response(null, { status: 404 });

  const cache = await openCardCache(origin, socialCardVersion(card));
  const cached = await cache?.match();
  if (cached) return new Response(cached.body, cached);

  try {
    const { bytes, complete } = await renderSocialCard(card, origin);
    const seconds = complete ? CARD_SECONDS : INCOMPLETE_CARD_SECONDS;
    cache?.put(bytes, seconds);
    return cardResponse(bytes, seconds);
  } catch (error) {
    console.error(`Failed to draw the social card of ${kind}/${name}`, error);
    return new Response(null, {
      status: 302,
      headers: {
        Location: absoluteUrl(defaultOgImages(lang)[0].url),
        "Cache-Control": "no-store",
      },
    });
  }
}

/**
 * パッケージ、SDK パッケージ、公開者のページの OGP 画像。
 *
 * 載せる画像まで 1 つの withOwnDb の中で読む。Prisma クライアントは 1 つで 20 MB を超える
 * ので、画像ごとに作ると、公開者のカード 1 枚で Worker のメモリの上限に届く。
 */
export async function GET(
  request: Request,
  props: RouteContext<"/api/og/[lang]/[kind]/[name]">,
): Promise<Response> {
  const params = await props.params;
  return withOwnDb(() => serveCard(request, params));
}
