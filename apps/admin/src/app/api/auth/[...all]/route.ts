import { getCloudflareContext } from "@beutl/next/cloudflare-context";
import { auth } from "@/lib/better-auth";

export async function GET(request: Request) {
  const response = auth.handler(request);
  // An OAuth callback spends a single-use code, so finish it even if the browser leaves.
  getCloudflareContext().ctx.waitUntil(response);
  return response;
}

export async function POST(request: Request) {
  return auth.handler(request);
}
