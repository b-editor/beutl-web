import { NextResponse, type NextRequest } from "next/server";
import { withOwnDb } from "@/lib/db/with-own-db";
import { serveContent } from "@/lib/serve-content";

type ContentProps = RouteContext<"/api/contents/[fileId]">;

export async function GET(request: NextRequest, props: ContentProps) {
  const { fileId } = await props.params;
  return withOwnDb(() => serveContent(request, fileId));
}

/** Return representation metadata without fetching or encoding an image body. */
export async function HEAD(request: NextRequest, props: ContentProps) {
  const headers = new Headers(request.headers);
  // RFC 9110 only defines Range for GET. HEAD describes the full representation.
  headers.delete("range");
  headers.delete("if-range");
  const headRequest = new Request(request.url, { method: "HEAD", headers, signal: request.signal });
  const { fileId } = await props.params;
  const response = await withOwnDb(() => serveContent(headRequest, fileId, { headOnly: true }));
  void response.body?.cancel().catch(() => {});
  return new NextResponse(null, { status: response.status, headers: response.headers });
}
