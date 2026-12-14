import { type NextRequest, NextResponse } from "next/server";
import { defaultLanguage } from "@beutl/i18n";
import { getLanguageFromPathname, negotiateLanguage } from "@beutl/i18n/language";

// ロケール接頭辞の付与と、サーバー側からリクエストパスを参照するための
// x-url / x-pathname 付与を行う。既定ロケールは redirect ではなく rewrite する
// ため、ブラウザ上のパスには接頭辞が付かないことがある (getLanguage 側で考慮)。
export function localeMiddleware(request: NextRequest) {
  // request.clone() は本文ストリームまで tee するので、ヘッダーの複製だけを行う。
  const headers = new Headers(request.headers);
  let url = request.url;
  if (process.env.NODE_ENV === "development") {
    // 片方でも欠けると "null://null/..." になり、x-url もリダイレクト先も壊れる。
    const proto = request.headers.get("x-forwarded-proto");
    const host = request.headers.get("x-forwarded-host");
    if (proto && host) {
      url = `${proto}://${host}${request.nextUrl.pathname}${request.nextUrl.search}`;
    }
  }

  headers.set("x-url", url);
  headers.set("x-pathname", request.nextUrl.pathname);

  const pathname = request.nextUrl.pathname;
  const search = request.nextUrl.search;

  if (
    [
      "/img",
      "/favicon.ico",
      "/robots.txt",
      // メタデータルートも言語接頭辞なしで解決されるためrewrite対象外にする。
      "/sitemap.xml",
      "/manifest.webmanifest",
      "/apple-icon.png",
      "/_next",
      "/api",
    ].some((i) => pathname.startsWith(i))
  ) {
    return NextResponse.next({
      request: {
        headers,
      },
    });
  }

  if (!getLanguageFromPathname(pathname)) {
    const preferredLanguage = negotiateLanguage(request.headers.get("accept-language") ?? "");

    if (preferredLanguage !== defaultLanguage) {
      return NextResponse.redirect(new URL(`/${preferredLanguage}${pathname}${search}`, url));
    }

    return NextResponse.rewrite(new URL(`/${defaultLanguage}${pathname}${search}`, request.url), {
      request: {
        headers,
      },
    });
  }

  return NextResponse.next({
    request: {
      headers,
    },
  });
}
