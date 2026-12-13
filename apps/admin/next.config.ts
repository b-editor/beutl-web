import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
};

export default nextConfig;
