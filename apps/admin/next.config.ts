import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {
  // Memoizes components and hooks at build time (babel-plugin-react-compiler).
  reactCompiler: true,
  // Type-checks hrefs and redirect targets against the app's routes.
  typedRoutes: true,
  // /api (better-auth) は proxy の matcher から除外されているため、
  // ページ応答に付与される HSTS と Referrer-Policy をここで補う。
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
  serverExternalPackages: [
    "@prisma/client",
    ".prisma/client",
    // pg (pgpass) は Node 組み込みモジュール (path/fs) に依存するため
    // サーバーバンドルから外部化する (instrumentation → prisma.ts 経由でロードされる)。
    "pg",
    "@prisma/adapter-pg",
  ],
  // 本番ビルドは `next build --webpack` のまま。理由は apps/web/next.config.ts。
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
};

export default nextConfig;

// `next typegen` (run by `typecheck`) loads this config as well. It needs no
// Worker bindings, and setting them up without a local Hyperdrive connection
// string, as in CI, only logs an unhandled rejection.
if (process.argv[2] !== "typegen") {
  initOpenNextCloudflareForDev();
}
