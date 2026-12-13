import { fetchWithBodyLimit } from "@beutl/api/worker-body-limit";
import { resolveWorkerSecrets } from "@beutl/api/worker-secrets";
import { runWithCloudflareContext } from "@beutl/next/cloudflare-context";
import vinextHandler from "vinext/server/fetch-handler";

const worker = {
  async fetch(request, env, ctx) {
    // Admin actions carry form fields only; keep the default 1 MiB cap
    // outside vinext as well, before authentication or body buffering.
    return fetchWithBodyLimit(
      request,
      env,
      ctx,
      async (bounded, nextEnv, nextCtx) => {
        const resolvedEnv = await resolveWorkerSecrets(nextEnv);
        return await runWithCloudflareContext({ env: resolvedEnv, ctx: nextCtx }, () =>
          vinextHandler.fetch(bounded, resolvedEnv, nextCtx),
        );
      },
      1024 * 1024,
    );
  },
};

export default worker;
