// OpenNext より外側の入口。
//
// 生成されるハンドラは、利用者の middleware を呼ぶより先に本文をまるごと
// `arrayBuffer()` で持つ。だから Next の中では「抱える前に断る」ことができない
// ——断れるのはここだけ。
//
// 名乗った長さが上限を超えていれば、本文には触れずに 413。長さを名乗らないものは
// 数えながら流し、超えたところで切る。どちらも、100MB を 1 リクエストで抱える道を
// 塞ぐためのもの。
//
// Server Action は URL ではなく Next-Action ヘッダーの ID で選ばれるので、AI の
// Action を AI 以外のパスへ送れば、そのパスの上限——全体の上限——で受ける。
// 画面ごとの上限は、その画面へ普通に送られてくるものを縮めるためのもので、
// 境界ではない。
import { fetchWithBodyLimit } from "./src/lib/worker-body-limit";
import { keepRenderingAfterDisconnect } from "./src/lib/worker-render-disconnect";
import { isRangeServedVideo, serveVideoWithRange } from "./src/lib/worker-video-range";
import { isCacheableJwksRequest, serveJwksFromCache } from "./src/lib/worker-jwks-cache";
import { freeImageTransformsEnabled, isContentRequest } from "./src/lib/image-transform-policy";
import {
  isPublicImageCacheRequest,
  servePublicContentImage,
} from "./src/lib/worker-content-image-cache";
import apiRuntime, { isApiRequest, handlePreviewRequest } from "@beutl/api/runtime";
import { resolveWorkerSecrets } from "@beutl/api/worker-secrets";
export {
  GitRepositoryDurableObject,
  PreviewSessionDurableObject,
  RemoteRelayDurableObject,
} from "@beutl/api/runtime";
//@ts-expect-error: Will be resolved by wrangler build
import openNext from "./.open-next/worker.js";

//@ts-expect-error: Will be resolved by wrangler build
export { DOQueueHandler } from "./.open-next/worker.js";
//@ts-expect-error: Will be resolved by wrangler build
export { DOShardedTagCache } from "./.open-next/worker.js";
//@ts-expect-error: Will be resolved by wrangler build
export { BucketCachePurge } from "./.open-next/worker.js";

export default {
  async fetch(request, env, ctx) {
    if (isRangeServedVideo(request)) return serveVideoWithRange(request, env.ASSETS);
    // Versioned APIs include streaming Git/LFS and storage uploads. Route them
    // before OpenNext buffers request bodies or applies the Web upload cap.
    const preview = await handlePreviewRequest(request, env);
    if (preview) return preview;
    if (isApiRequest(request)) return apiRuntime.fetch(request, env, ctx);
    // Only the content route can use the bounded presets. The generic
    // /_next/image optimizer must not spend the shared transformation quota.
    const contentRequest = isContentRequest(request);
    const imageEnv =
      freeImageTransformsEnabled(env) && contentRequest ? env : { ...env, IMAGES: undefined };
    // 閲覧者が離れても、ページの描画は閉じずに最後まで続ける。
    // 理由は worker-render-disconnect.ts を参照。
    const render = (incoming) =>
      keepRenderingAfterDisconnect(incoming, ctx, (forwarded) =>
        fetchWithBodyLimit(forwarded, imageEnv, ctx, async (bounded, nextEnv, nextCtx) =>
          openNext.fetch(bounded, await resolveWorkerSecrets(nextEnv), nextCtx),
        ),
      );
    // The desktop API's token check fetches this key set from this Worker.
    // See worker-jwks-cache.ts.
    if (isCacheableJwksRequest(request))
      return serveJwksFromCache(request, ctx, caches.default, render);
    if (contentRequest && request.method === "GET" && isPublicImageCacheRequest(request)) {
      return servePublicContentImage(request, ctx, render);
    }
    return await render(request);
  },
  async scheduled(controller, env, ctx) {
    await apiRuntime.scheduled(controller, env, ctx);
  },
};
