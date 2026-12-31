import type { NextConfig } from "next";
import { dashboardRedirects } from "./next.redirects.mjs";

const nextConfig: NextConfig = {
  // title、canonical、hreflang などを、どの User-Agent にも <head> の中で返す。
  // 既定では一部のクローラー (Bingbot、Twitterbot など) だけがこの扱いで、Googlebot や
  // AI のクローラーには本文のあとから <body> の中に流れ、スクリプトを実行しても <head> へ
  // は移らない。Google は <head> の外にある canonical と hreflang を無視する。
  // generateMetadata はどれもページ本体と同じデータしか待たないので、応答は遅くならない。
  htmlLimitedBots: /.*/,
  async redirects() {
    return [
      ...dashboardRedirects(),
      // 以前の OGP 画像。過去の投稿の埋め込みが、いまも読みに来ることがある。
      ...["ja", "en"].map((lang) => ({
        source: `/img/ogp-${lang}.png`,
        destination: `/img/og/${lang}.jpg`,
        permanent: true,
      })),
    ];
  },
  // /api は proxy の matcher から除外されているため、ページ応答に付与される
  // HSTS と Referrer-Policy をここで補う。X-Content-Type-Options と
  // X-Frame-Options は /api/contents の応答が自前で付けるため入れない
  // (重複した値は単一トークンを期待するヘッダーの効力を失わせる)。
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
        ],
      },
      // 法務ドキュメントは内容が静的でセッションにも依存しないため、
      // エッジで1時間キャッシュする。ストア・LPは通貨推測やセッション表示が
      // 混ざるため対象外。
      {
        source: "/:lang/docs/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
          },
        ],
      },
      {
        // 接頭辞なしURLは Accept-Language で rewrite/redirect が切り替わるため、
        // 共有キャッシュが言語を取り違えないよう Vary を付ける。
        source: "/docs/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
          },
          {
            key: "Vary",
            value: "Accept-Language",
          },
        ],
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "beutl.beditor.net",
        port: "",
        pathname: "/api/**",
      },
      {
        protocol: "https",
        hostname: "beutl-dev.94ea453734259af6089d634954e014ab.r2.cloudflarestorage.com",
        port: "",
      },
    ],
  },
  experimental: {
    // Material packages routinely exceed the 1 MB default Server Action body limit.
    serverActions: {
      bodySizeLimit: "100mb",
    },
  },
};

export default nextConfig;
