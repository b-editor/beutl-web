# Dependency patches

## @ai-sdk/gateway 4.0.132

The image and video adapters serialize seeds using a truthiness check, which
silently omits the valid seed `0`. The patch changes both checks to test for
null/undefined in the shipped JavaScript and its TypeScript source.

`tests/contract/ai-gateway-sdk-wire.test.ts` exercises the installed SDK and
checks zero, nonzero and absent seeds on the outgoing HTTP requests. Remove
this patch when upgrading to an SDK version that passes these tests without it.

## isomorphic-git

The published `NEEDS_CODE_POINT_ORDER` regular expression carries U+FFFF as a
raw character rather than an escape (still so in 1.45.6). esbuild escapes
non-ASCII characters in strings but writes regular expression literals as they
are, so that one character survives minification into the Web Worker bundle. A
single character above U+00FF makes V8 hold the whole source as UTF-16,
doubling the heap the 22 MB source takes. The patch writes it as `\uffff` in
the ESM and CommonJS builds of the package, `managers` and `models` entry
points.

The patch is keyed by the package name without a version, so pnpm applies it
to whichever version is installed and Dependabot updates keep it. The patch
made for 1.44.9 applied unchanged to 1.44.13, where two of its lines had moved,
but not to 1.45.6, where three of its hunks had moved by up to 28 lines, so it
was regenerated against 1.45.6.
When the patch does not apply, the install stops with `ERR_PNPM_PATCH_FAILED`
("Could not apply patch"), so CI fails on an update that changes the patched
lines; regenerate the patch against the new version then.
`tests/contract/cloudflare-memory-footprint.test.ts` minifies those entry points
and fails if a character above U+00FF remains, as does the bundle check in
`check:runtime`. Remove the patch when it no longer applies and that test passes
without it: the release then escapes the character itself.

## @ui-sdk/core

The toast queue joins the announcements of several toasts with a regular
expression whose character class holds `…`, `。`, `！` and `？` as raw
characters (still so in 0.1.0-beta.24). For the same reason as the
isomorphic-git patch above, they survive minification into the Web Worker
bundle, where any character above U+00FF makes V8 hold the whole source as
UTF-16. The patch writes them as `\u` escapes in
`dist/components/toast/toast-api.js`; Next's SWC and esbuild both keep the
escapes of a regular expression literal as written.

The patch is keyed by the package name without a version, like the
isomorphic-git one, so a dependency update keeps it. Regenerate it when it no
longer applies to a new version, or remove it once the release escapes the
characters itself.

`check:runtime` checks only the minified Web Worker for such characters. The
admin Worker is not minified, and its comments alone already hold some. In the
pull request build, the Web check fails while any remains and prints the first
five with their code points and the bundle text around each; it does not name
the module. Other ui-sdk modules hold such characters too (date input, trigger
menu, agent). None of them is bundled today, and the same check reports any
that starts to be.

## next 16.5.1

Next strips `_rsc` from the URL that middleware sees and copies it back onto a
middleware rewrite only when the value is truthy. The fetch Next makes to
stream a Server Action's `redirect()` target carries no router headers, so its
`_rsc` is empty. On the default locale, `localeMiddleware` rewrites that
request to `/ja/...`, OpenNext hands Next the rewritten URL without `_rsc`, and
the RSC hash check answers 307 to the same URL until fetch fails with
`Too many redirects`. The patch restores the value whenever it is present, in
both the CommonJS and ESM builds of `dist/server/web/adapter.js`. A Node.js
`proxy.ts` runs through the same adapter (Next's middleware template requires
it, and OpenNext bundles the patched copy), so renaming the middleware to a
proxy does not make the patch unnecessary.

`tests/contract/next-middleware-rsc-rewrite.test.ts` runs the installed adapter
with `localeMiddleware` and checks empty, non-empty and absent `_rsc` values.
Remove this patch when upgrading to a Next version that passes these tests
without it (Next 16.5.1 still uses the truthy check).

The `patchedDependencies` entries in `pnpm-workspace.yaml` and the lockfile
apply the patches during installation; they must remain committed with them.
