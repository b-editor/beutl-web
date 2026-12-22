import "server-only";
import { createHash } from "node:crypto";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";

const KEEP_MILLISECONDS = 60_000;
const POLL_MILLISECONDS = 250;
const MAX_POLLS = 40;

// The first request for each callback. Only that one saves the result: a repeat that
// gave up waiting would save its own error over it.
const firstRequests = new WeakMap<Request, string>();

/**
 * Names one callback URL, for the browser that began the sign-in only: like Better
 * Auth's own check, it needs the signed state cookie to match the state in the URL.
 */
async function callbackIdentifier(ctx: GenericEndpointContext): Promise<string | null> {
  const state = ctx.query?.state;
  const cookie = ctx.context.createAuthCookie("state").name;
  if (!state || (await ctx.getSignedCookie(cookie, ctx.context.secret)) !== state) return null;
  const url = createHash("sha256").update(JSON.stringify(ctx.query)).digest("base64url");
  return `oauth-callback:${url}`;
}

/**
 * Safari on iOS can drop the callback it has just requested and request it again. The
 * state and the code work once, so the repeat ended in `state_mismatch` although the
 * first request had signed in. For a minute, a repeat gets the result of the first.
 */
export const repeatableOAuthCallback = {
  id: "repeatable-oauth-callback",
  hooks: {
    before: [
      {
        matcher: (ctx) => ctx.path === "/callback/:id",
        handler: createAuthMiddleware(async (ctx) => {
          const identifier = await callbackIdentifier(ctx);
          if (!identifier || !ctx.request) return;
          const { internalAdapter } = ctx.context;
          const expiresAt = new Date(Date.now() + KEEP_MILLISECONDS);
          if (
            await internalAdapter.reserveVerificationValue({ identifier, value: "", expiresAt })
          ) {
            firstRequests.set(ctx.request, identifier);
            return;
          }
          // The first request may still be waiting for the provider.
          for (let poll = 0; poll < MAX_POLLS; poll++) {
            const first = await internalAdapter.findVerificationValue(identifier);
            if (!first || new Date(first.expiresAt) < new Date()) return;
            if (first.value) {
              const { location, token } = JSON.parse(first.value);
              const session = token && (await internalAdapter.findSession(token));
              if (session) await setSessionCookie(ctx, session);
              throw ctx.redirect(location);
            }
            await new Promise((resolve) => setTimeout(resolve, POLL_MILLISECONDS));
          }
        }),
      },
    ],
    after: [
      {
        matcher: (ctx) => ctx.path === "/callback/:id",
        handler: createAuthMiddleware(async (ctx) => {
          const identifier = ctx.request && firstRequests.get(ctx.request);
          const location = ctx.context.responseHeaders?.get("location");
          if (!identifier || !location) return;
          const token = ctx.context.newSession?.session.token;
          await ctx.context.internalAdapter.updateVerificationByIdentifier(identifier, {
            value: JSON.stringify({ location, token }),
          });
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;
