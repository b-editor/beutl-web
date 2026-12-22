import "server-only";
import { createHash } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";

const KEEP_MILLISECONDS = 60_000;
const POLL_MILLISECONDS = 250;
const MAX_POLLS = 40;

// The first callback request of each sign-in. Only that one saves a result: a repeat
// that gave up waiting would save its own error over it.
const firstRequests = new WeakMap<Request, { identifier: string; url: string }>();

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
          const { internalAdapter, secret } = ctx.context;
          const { request } = ctx;
          const state = ctx.query?.state;
          // Better Auth only redirects a POST callback to GET.
          if (request?.method !== "GET" || !state) return;
          // As in Better Auth's own check, only the browser that began the sign-in has this.
          const cookie = ctx.context.createAuthCookie("state").name;
          if ((await ctx.getSignedCookie(cookie, secret)) !== state) return;

          // One row for each sign-in, whatever else the URL contains.
          const identifier = `oauth-callback:${state}`;
          const url = createHash("sha256").update(request.url).digest("base64url");
          const reserved = await internalAdapter.reserveVerificationValue({
            identifier,
            value: JSON.stringify({ url }),
            expiresAt: new Date(Date.now() + KEEP_MILLISECONDS),
          });
          if (reserved) {
            firstRequests.set(request, { identifier, url });
            return;
          }
          // The first request may still be waiting for the provider.
          for (let poll = 0; poll < MAX_POLLS; poll++) {
            const row = await internalAdapter.findVerificationValue(identifier);
            if (!row || new Date(row.expiresAt) < new Date()) return;
            const first = JSON.parse(row.value);
            if (first.url !== url) return;
            if (first.location) {
              const session = first.token && (await internalAdapter.findSession(first.token));
              if (session) await setSessionCookie(ctx, session);
              throw ctx.redirect(first.location);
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
          const first = ctx.request && firstRequests.get(ctx.request);
          const location = ctx.context.responseHeaders?.get("location");
          if (!first || !location) return;
          const token = ctx.context.newSession?.session.token;
          await ctx.context.internalAdapter.updateVerificationByIdentifier(first.identifier, {
            value: JSON.stringify({ url: first.url, location, token }),
          });
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;
