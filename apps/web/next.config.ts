import type { NextConfig } from "next";
import analyzer from "@next/bundle-analyzer";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import { dashboardRedirects } from "./next.redirects.mjs";

const nextConfig: NextConfig = {
  // Memoizes components and hooks at build time (babel-plugin-react-compiler).
  reactCompiler: true,
  // Type-checks hrefs and redirect targets against the app's routes. A path
  // the proxy serves without its locale goes through unlocalizedRoute().
  typedRoutes: true,
  async redirects() {
    return dashboardRedirects();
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
  serverExternalPackages: [
    "@prisma/client",
    ".prisma/client",
    // Preserve the parser's dynamic dependency imports for OpenNext to bundle.
    "music-metadata",
    // pg (pgpass) は Node 組み込みモジュール (path/fs) に依存するため
    // サーバーバンドルから外部化する (instrumentation → prisma.ts 経由でロードされる)。
    "pg",
    "@prisma/adapter-pg",
  ],
  // 本番ビルドは `next build --webpack` のまま。Turbopack のビルドも OpenNext で
  // 動くが、手元の workerd で同じページを巡回した後の GC 後のヒープが 68MB から
  // 74MB に増えた (Next 16.5.1 で計測)。Worker は 128MB の上限に近いところで
  // 動いている。
  webpack: (config) => {
    // instrumentation hook のバンドルには serverExternalPackages が適用されないため、
    // pg 系を明示的に外部化する (ランタイムの node_modules から解決される)。
    config.externals = [
      ...(Array.isArray(config.externals)
        ? config.externals
        : config.externals
          ? [config.externals]
          : []),
      { pg: "commonjs pg", pgpass: "commonjs pgpass" },
    ];
    return config;
  },
  experimental: {
    // Material packages routinely exceed the 1 MB default Server Action body limit.
    serverActions: {
      bodySizeLimit: "100mb",
    },
    // A request that goes through the proxy has its body buffered, and
    // whatever runs past this limit is dropped. The 10 MB default cut a larger
    // upload down to a body its own handler could no longer parse.
    proxyClientMaxBodySize: "100mb",
  },
};

const withBundleAnalyzer = analyzer({
  enabled: process.env.ANALYZE === "true",
});

export default withBundleAnalyzer(nextConfig);

// `next typegen` (run by `typecheck`) loads this config as well. It needs no
// Worker bindings, and setting them up without a local Hyperdrive connection
// string, as in CI, only logs an unhandled rejection.
if (process.argv[2] !== "typegen") {
  initOpenNextCloudflareForDev();
}
