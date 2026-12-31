/** Enable only after confirming the account uses Images Free, which rejects
 * new transformations at its limit instead of charging for overages. */
export function freeImageTransformsEnabled(env: {
  BEUTL_IMAGE_FREE_TRANSFORMS_ENABLED?: string;
}): boolean {
  return env.BEUTL_IMAGE_FREE_TRANSFORMS_ENABLED === "true";
}

/** The cards of the packages and the publishers show their stored images. */
export function isSocialCardRequest(request: Request): boolean {
  return (
    (request.method === "GET" || request.method === "HEAD") &&
    // An encoded slash could make the router see another path than this one.
    /^\/api\/og\/[\w-]+\/[a-z]+\/(?:(?!%2f|%5c)[^/])+$/iu.test(new URL(request.url).pathname)
  );
}

/** The content route serves originals and bounded image presets. */
export function isContentRequest(request: Request): boolean {
  return (
    (request.method === "GET" || request.method === "HEAD") &&
    /^\/api\/contents\/[a-z\d_-]+\/?$/iu.test(new URL(request.url).pathname)
  );
}
