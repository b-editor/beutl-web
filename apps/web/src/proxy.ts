import type { NextRequest } from "next/server";
import { getCloudflareContext } from "@beutl/next/cloudflare-context";
import { s3PublicOriginFromEnv } from "@beutl/api/storage/bucket-from-env";
import { getLanguageFromPathname } from "@beutl/i18n/language";
import { localeMiddleware } from "@beutl/next/middleware";
import { applySecurityHeaders } from "@beutl/next/security-headers";

// matcher は Next.js がこのファイルから静的に読み取るため、共有パッケージへ
// 移さず各アプリで宣言する。処理本体は localeMiddleware に集約している。
function storageOrigin(): string | undefined {
  try {
    return s3PublicOriginFromEnv(getCloudflareContext().env);
  } catch {
    // Proxy may run without an OpenNext request context (tests, early
    // startup). Without an endpoint we simply omit the direct-upload CSP entry.
    return undefined;
  }
}

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const lang = getLanguageFromPathname(pathname);
  const preview = (lang ? pathname.slice(lang.length + 1) : pathname).startsWith("/preview/");
  const response = applySecurityHeaders(localeMiddleware(request), {
    NODE_ENV: process.env.NODE_ENV,
    STORAGE_ORIGIN: storageOrigin(),
    WEBSOCKET_ORIGIN: preview ? request.nextUrl.origin.replace(/^http/u, "ws") : undefined,
  });
  if (preview) {
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "no-store");
  }
  return response;
}

export const config = {
  matcher: [
    // _next と /api を除く。/api は localeMiddleware が素通しするだけだが、
    // matcher に含めると Next.js が本文を proxy 用に複製し、既定 10MB を
    // 超えた分を捨てる。それより大きいアップロードは、閉じ境界を欠いた
    // multipart としてハンドラに届く。
    "/((?!_next|api/|\\.well-known/).*)",
  ],
};
