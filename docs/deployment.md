# Deployment configuration

This document records configuration and operational requirements shared by the
three Cloudflare Workers. The public Web app and desktop APIs deploy together
as `beutl-web`; `packages/api` has no independent deployment. Worker routes and deploy commands are listed in the
root [README](../README.md#deployment).

## Configuration sources

Cloudflare bindings are declared alongside each deployable application:

- Web and public API: [`apps/web/wrangler.jsonc`](../apps/web/wrangler.jsonc)
- NuGet API: [`apps/nuget-server/wrangler.jsonc`](../apps/nuget-server/wrangler.jsonc)
- Admin: [`apps/admin/wrangler.jsonc`](../apps/admin/wrangler.jsonc)

Every configuration sets `workers_dev` and `preview_urls` to `false`, so each
Worker answers only on its custom domain or service binding. Keep both settings:
Wrangler re-enables the workers.dev URL on the next deployment when
`workers_dev` is missing, even if it was turned off in the dashboard.

Local environment placeholders are documented in
[`apps/web/.env.sample`](../apps/web/.env.sample) and
[`apps/admin/.env.sample`](../apps/admin/.env.sample). Production secrets use
Cloudflare Secrets Store. Local Next.js development still reads ignored `.env`
files; local Worker previews need local Secrets Store entries as described below.
Never commit secret values.

`JWT_SECRET`, `JWT_ISSUER`, and `JWT_AUDIENCE` belong to the Web Worker, which
both issues and validates desktop JWTs. Public versioned APIs, Git Durable
Objects and all scheduled reconcilers use the Web deployment and bindings.
Desktop APIs remain on Web. NuGet protocol endpoints have their own Worker.

## Direct storage multipart uploads

When `BEUTL_STORAGE_PROVIDER=s3`, the Web release form sends storage parts
straight to the bucket with presigned URLs. The Worker only signs the part and
never holds its body, so a large file is not bounded by the Worker's memory
limit.

The bucket must allow `PUT` from the Web origin and expose `ETag`; without the
exposed header the browser cannot finish the upload. Backblaze B2's
S3-compatible API supports presigned URLs and `PutBucketCors`. Add the rule in
the B2 console under the bucket's CORS rules (choose the S3 Put/Get/Head Object
operations), or send the XML below to
`https://s3.<region>.backblazeb2.com/<bucket>/?cors` with an application key
that can write the bucket.

```xml
<CORSConfiguration>
  <CORSRule>
    <AllowedOrigin>https://beutl.beditor.net</AllowedOrigin>
    <AllowedOrigin>http://localhost:3000</AllowedOrigin>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedHeader>*</AllowedHeader>
    <ExposeHeader>ETag</ExposeHeader>
    <MaxAgeSeconds>3600</MaxAgeSeconds>
  </CORSRule>
</CORSConfiguration>
```

R2 bindings and providers without presigning keep the Worker-proxied path and
its 5 MiB parts.

## Secrets Store

All three Wrangler configurations use store
`de6d4a1dd7db4471aef97c1e0db1ee05`. **Populate the store before deploying these
configurations.** Creating bindings does not copy existing Worker secret values.

### Required account secrets

Create these 18 distinct names with scope `workers`. Use the existing production
values when migrating so sessions, desktop tokens and download tickets continue
to work. Shared bindings read one account secret rather than separate copies.

| Secret name in the store     | Worker bindings                                                  |
| ---------------------------- | ---------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`         | Web and Admin: `BETTER_AUTH_SECRET`                              |
| `AUTH_GOOGLE_SECRET`         | Web and Admin: `AUTH_GOOGLE_SECRET`                              |
| `AUTH_GITHUB_SECRET`         | Web and Admin: `AUTH_GITHUB_SECRET`                              |
| `AUTH_RESEND_KEY`            | Web and Admin: `AUTH_RESEND_KEY`                                 |
| `AUTH_SECRET`                | Web: email-change and account-deletion confirmation-token secret |
| `GITHUB_PAT`                 | Web: GitHub API credential                                       |
| `IPINFO_TOKEN`               | Web: currency lookup credential                                  |
| `JWT_SECRET`                 | Web and NuGet: desktop JWT signing key                           |
| `NUGET_DOWNLOAD_SECRET`      | Web and NuGet: browser download signing key                      |
| `STRIPE_SECRET_KEY`          | Web: Stripe API key                                              |
| `ADMIN_STRIPE_SECRET_KEY`    | Admin: `STRIPE_SECRET_KEY` (keep its existing restricted key)    |
| `STRIPE_ENDPOINT_SECRET`     | Web: Stripe webhook signing key                                  |
| `BEUTL_S3_ACCESS_KEY_ID`     | All three, including Web's Git Durable Objects                   |
| `BEUTL_S3_SECRET_ACCESS_KEY` | All three, including Web's Git Durable Objects                   |
| `PREVIEW_TURN_KEY_ID`        | Web: Mobile Preview / Remote Control TURN key ID                 |
| `PREVIEW_TURN_API_TOKEN`     | Web: Mobile Preview / Remote Control TURN API token              |
| `GRAFANA_TEMPO_TOKEN`        | Admin: usage report                                              |
| `GRAFANA_LOKI_TOKEN`         | Admin: error logs                                                |

Do not replace Admin's restricted Stripe credential with Web's payment key.
OAuth client IDs, public URLs, Stripe Price IDs and other non-secret settings
remain ordinary `vars`. Database runtime access remains through Hyperdrive;
`DATABASE_URL` for migrations and `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` for
builds stay in their existing local/CI environments.

`BEUTL_S3_SESSION_TOKEN` remains a commented binding in all three Wrangler files.
Create this additional secret and enable its binding only when using temporary
S3 credentials.

For R2-only storage, leave `BEUTL_S3_ENDPOINT` and `BEUTL_S3_BUCKET` unset;
the bound credentials alone do not enable an S3 fallback. When enabling S3 as
the primary store or a fallback, set both variables on each Worker using that
store. [Hosted Git](hosted-git.md#storage-configuration) also requires the S3
connection settings on Web, even when ordinary files use R2.

### Registration and deployment

Use the Cloudflare dashboard's **Secrets Store** page, or authenticate Wrangler
and create each required name interactively from the repository root:

```sh
vp exec --filter @beutl/web wrangler login
vp exec --filter @beutl/web wrangler secrets-store secret create de6d4a1dd7db4471aef97c1e0db1ee05 --name BETTER_AUTH_SECRET --scopes workers --remote
```

Repeat the second command with each name in the table. Enter the value at the
hidden prompt, not in the command line. Retrieve existing values from the
original credential source; Worker secret listings expose names, not values.
Use production values rather than copying development `.env` files blindly.

The CI `CLOUDFLARE_API_TOKEN` needs **Account Secrets Store Edit** in addition
to its current deployment permissions, even when it only binds existing secrets.
Every bound secret must have the `workers` scope. See Cloudflare's
[Workers integration](https://developers.cloudflare.com/secrets-store/integrations/workers/)
and [access control](https://developers.cloudflare.com/secrets-store/access-control/).

Once all enabled bindings exist, deploy in the existing order: NuGet, Web,
Admin. `secrets_store_secrets` replaces same-name legacy Worker bindings
in the deployed version; do not delete live Worker secrets ahead of the cutover.
Check sign-in/session sharing, desktop JWT validation, NuGet downloads, Stripe webhooks and Git/S3 access after deployment. A build or local
runtime check does not verify the production store or perform this cutover.

### Rotating application signing secrets

If the existing values cannot be recovered, `BETTER_AUTH_SECRET`, `AUTH_SECRET`
and `NUGET_DOWNLOAD_SECRET` can each be replaced with a separately generated
random value (for example, `openssl rand -base64 32`) with these effects:

- `BETTER_AUTH_SECRET`: Web/Admin sessions and in-progress OAuth or passkey
  operations become invalid. Users must sign in or restart the operation.
- `AUTH_SECRET`: outstanding email-change and account-deletion confirmation
  links become invalid. Request a new confirmation email.
- `NUGET_DOWNLOAD_SECRET`: outstanding 120-second download tickets become
  invalid. Start the download again from Web.

The current application configuration retains user accounts, purchases and
registered passkeys. Share the new `BETTER_AUTH_SECRET` between Web and Admin,
and the new `NUGET_DOWNLOAD_SECRET` between Web and NuGet. Complete the related
Worker deployments together: mixed old/new keys temporarily break session
sharing or authenticated downloads. Provider-issued credentials must instead
be obtained or rotated through the corresponding provider.

### Runtime and local development

Worker fetch handlers and Web cron resolve `binding.get()` before calling the
existing application. Git Durable Objects resolve S3 credentials for both fetch
and alarm events, and refresh their S3 client when credentials change. Values
are passed as strings to existing consumers and refreshed in `process.env`
for Next.js. Reads are scoped to each invocation; failed reads stop it without
falling back to an old credential. Plain string secrets remain supported during
migration and for local tests.

`vp run dev` and `vp run dev:admin` retain their `.env` workflow. For `wrangler dev`
or local `preview`, create **local** entries for every enabled binding, using
the same store ID and `secret_name` but omitting `--remote`:

```sh
vp exec --filter @beutl/web wrangler secrets-store secret create de6d4a1dd7db4471aef97c1e0db1ee05 --name BETTER_AUTH_SECRET --scopes workers
```

Repeat in each application's directory (or with its workspace filter): local
state defaults to that application's `.wrangler/state`. Use development values;
production store entries are not available locally. Do not also define the
same bindings in `.dev.vars`; keep ordinary local settings there instead.
When using a Next.js `.env` beside the Worker config, disable its Wrangler
autoload with `CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false` for Worker previews.
Next.js still loads `.env` for its own development/build process.

The CI runtime checks seed disposable local stores with test values, exercise
the real binding API, and remove their temporary state afterwards.

## NuGet registry deployment

Apply `20261013000000_nuget_registry`, `20261016000000_nuget_semver_level`, and
`20261016010000_nuget_metadata_invalid` before deploying the new application
code. These include the SemVer 2 backfill and the invalid-metadata flag used by
catalog queries. Complete the [metadata backfill](../README.md#nuget-packages)
before the manual cutover.
The migration locks only currently published Web releases and reserves those
version identities. It refuses package IDs that differ only by case; resolve
such IDs manually. Retain the `Package_name_lower_key` SQL expression index in
later schema changes. No old NuGet data or credentials are imported.

The preflight also rejects historical IDs outside the NuGet ID syntax, including
leading dots and repeated separators. Find them on the old schema with:

```sql
SELECT "id", "name" FROM "Package"
WHERE length("name") > 100 OR "name" !~ '^[A-Za-z0-9_]+([._-][A-Za-z0-9_]+)*$';
```

Choose an unused valid ID for each affected project. If its artifacts already
declare that valid nuspec ID, update `Package.name` to match it, retaining the
row's `id` and ownership. Otherwise publish corrected artifacts under a valid
project ID through the old dashboard, then remove the obsolete project before
retrying. Renaming the database row alone cannot fix an invalid nuspec ID.

Historical versions must also fit NuGet's 128-character limit and numeric
component range (0–2147483647). The preflight rejects unsupported versions before
changing the schema. Find affected releases on the old schema with:

```sql
SELECT "id", "packageId", "version" FROM "Release"
WHERE CASE
  WHEN length("version") > 128 OR "version" !~ '^v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$' THEN true
  ELSE split_part(regexp_replace("version", '^v', ''), '.', 1)::DECIMAL > 2147483647
    OR split_part("version", '.', 2)::DECIMAL > 2147483647
    OR split_part(split_part(split_part("version", '.', 3), '-', 1), '+', 1)::DECIMAL > 2147483647
END;
```

Publish a corrected artifact with a supported version through the old dashboard,
then remove the unsupported release and retry. If the artifact already declares
a supported version, correct the release row to match it after checking for
collisions. Changing the database version cannot repair an unsupported nuspec.

Before changing the schema, it also rejects duplicate release identities,
including drafts, `v` prefixes, build metadata and prerelease casing. Inspect
collisions on the old schema with:

```sql
SELECT "packageId", lower(regexp_replace(split_part("version", '+', 1), '^v', '')) AS identity,
       array_agg("id") AS release_ids, array_agg("version") AS versions
FROM "Release"
GROUP BY "packageId", identity
HAVING count(*) > 1;
```

For each collision, choose the release and artifact to retain. Use the old
dashboard to remove redundant releases; if artifacts differ, publish the other
artifact under a distinct version before removing its conflicting release.
Unpublishing alone does not remove the collision. The migration does not delete
or choose artifacts automatically. If Prisma recorded the preflight as failed,
resolve the data first, mark `20261013000000_nuget_registry` as rolled back with
`prisma migrate resolve --rolled-back`, and retry the migration. The migration
backfills canonical `nugetVersion` values while retaining original display versions.
Once any version has been published, its package ID stays permanently reserved
even if the project or account is deleted.

Configure `beutl-nuget-server` with the same Hyperdrive and object storage as Web.
Web and NuGet bind the same `NUGET_DOWNLOAD_SECRET` account secret. This signs
120-second, file-bound browser download tickets. They also share the desktop
`JWT_SECRET` account secret; match `JWT_ISSUER` and `JWT_AUDIENCE` in their vars
for existing desktop clients. Keep the image Worker's separate JWT credentials.

Deploy NuGet before Web, and switch `nuget.beditor.net` to the new Worker during
the manually managed cutover. The CI deploy order includes NuGet before Web.
The NuGet Wrangler configuration intentionally omits routes. At cutover, remove
any conflicting DNS record or previous Worker domain attachment, then attach
`nuget.beditor.net` to `beutl-nuget-server` in Cloudflare's Domains & Routes settings.
Automatic deployments leave this manually managed domain attachment unchanged.
The NuGet Worker serves no HTML. SDK packages appear in the Web store's **SDK**
filter with `type=development`; their details live at `/[lang]/packages/[name]`.
`NUGET_PUBLIC_ORIGIN` defaults to `https://nuget.beditor.net`; for local testing,
set it to the local NuGet Worker URL in both applications. Configure
`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_BEUTL_DATABASE_HYPERDRIVE` for
local database access. Production deployment and data movement are separate
operational steps, not part of a dry-run build.

## First hosted Git deployment

The `hosted-git-v1` Durable Object migration creates a new namespace in the
Web Worker. Cloudflare `versions upload` cannot apply a pending Durable Object
migration. After reviewing the change and applying the database migration,
perform the first Web release with `vp run deploy:web` (`vinext-cloudflare deploy`)
before using `vp run upload:web` for later preview versions. This is a production
release step; a successful local build or dry run does not apply the migration.

## Hosted Git repository kinds

Apply `20261220000000_git_repository_kind` to the production database before
the Web release that includes it. The migration adds `GitRepository.kind`,
which the Web Worker reads whenever it reads or writes a repository; a Worker
deployed first answers those requests with errors until the column exists.
The column is additive and defaults to `project`, so the Worker already
running keeps working once the migration is applied.

## Git access tokens and devices

Apply `20261227000000_git_access_token_device` to the production database before
the Web release that includes it. The migration adds
`GitAccessToken.issuedByDeviceId`, which the Web Worker uses whenever it lists
or creates the tokens of a repository and when a user disconnects a device; a
Worker deployed first answers those requests with errors until the column
exists. Git and LFS requests with an existing token do not
read it. The column is nullable, so the Worker already running keeps working
once the migration is applied.

## NuGet Trusted Publishing

Apply `20261228000000_nuget_trusted_publishing` to the production database
before the NuGet, Web and Admin releases that include it. The migration adds
`NugetTrustedPublisher` and two columns of `NugetToken`. The NuGet Worker reads
them for every request with an API key, and the Web and Admin Workers for the API
keys page and the administrator's view of a user; a Worker deployed first answers
those requests with errors until they exist. The columns are nullable, so the
Workers already running keep working once the migration is applied.

No secret is needed. The NuGet Worker reads GitHub's public signing keys, and
accepts only tokens issued for the audience `NUGET_PUBLIC_ORIGIN`. The Web Worker
looks a repository up with its existing `GITHUB_PAT`.

## Publisher identities

Apply `20260928010000_unique_profile_user_names` before enabling the updated
profile and signup flows. It preserves name spelling and adds case-insensitive
uniqueness at the database boundary. Pause signups and profile edits in both
Web and Admin while applying it. The preflight stops before unlocking the table
if existing names collide; identify affected rows with:

```sql
SELECT lower("userName"), array_agg("userId")
FROM "Profile"
GROUP BY lower("userName")
HAVING count(*) > 1;
```

Resolve conflicting identities after verifying their owners, then retry the
migration. Do not assign ownership by row order or automatically rename an
existing publisher. If Prisma recorded the duplicate-name preflight as failed,
run `vp exec prisma migrate resolve --rolled-back 20260928010000_unique_profile_user_names`
from `packages/db` before retrying `vp exec prisma migrate deploy`.
Keep the `Profile_userName_lower_key` expression index
when generating later migrations; it is maintained in SQL rather than the
Prisma model.

## Object storage

Optional hosted Git uses private Backblaze B2 storage and adds Git/LFS
bytes to the existing account meter. See [Hosted Git and large media](hosted-git.md)
for the required migration, Web Worker configuration, transfer limits and cleanup.
Git/LFS uses the same `BEUTL_S3_*` configuration and private bucket as
File storage. Its lifecycle rules must preserve referenced Git/LFS versions.

User files live in one object store used by the Web Worker's UI, public APIs
and scheduled reconcilers. The admin and NuGet Workers use the same bucket. The admin Worker takes the same configuration so that
`/admin/storage` can show where each file's object lives and move it.

`BEUTL_STORAGE_PROVIDER` selects the implementation:

| Value                     | Storage                                             | Configuration                         |
| ------------------------- | --------------------------------------------------- | ------------------------------------- |
| `r2` (default when unset) | Cloudflare R2 through the `BEUTL_R2_BUCKET` binding | `r2_buckets` in each `wrangler.jsonc` |
| `s3`                      | Any S3 compatible service over signed HTTPS         | `BEUTL_S3_*` vars and secrets below   |

### S3 compatible storage

Set `BEUTL_STORAGE_PROVIDER=s3` on all four Workers (Web/API, admin, NuGet,
and private image edit) together with:

- `BEUTL_S3_ENDPOINT`: the service URL, for example `https://s3.example.com`,
  `https://<account>.r2.cloudflarestorage.com`, or an endpoint with a path
  prefix. Workers fetch with `global_fetch_strictly_public`, so the endpoint
  must be publicly reachable.
- `BEUTL_S3_BUCKET`: the bucket name.
- `BEUTL_S3_ACCESS_KEY_ID`, `BEUTL_S3_SECRET_ACCESS_KEY`, and, for temporary
  credentials, `BEUTL_S3_SESSION_TOKEN`: all three are credentials and must be
  stored in Secrets Store, never as `vars`. The access key bindings are enabled
  in all four Wrangler configurations. Enable the commented session token
  binding only for temporary credentials.
- `BEUTL_S3_REGION`: the signing region. It defaults to `auto`, which R2 and
  MinIO accept; AWS S3, Backblaze B2, and Wasabi need their real region.
- `BEUTL_S3_FORCE_PATH_STYLE`: `true` (default) requests
  `https://endpoint/bucket/key`; `false` requests `https://bucket.endpoint/key`.
- `BEUTL_S3_ALLOW_INSECURE_HTTP`: an `http://` endpoint is refused unless this
  is `true`. Signed requests carry the credentials and the object data, so
  this is for a local MinIO during development only.

The credential needs `GetObject`, `PutObject`, `DeleteObject`, and the
multipart upload permissions (`CreateMultipartUpload`, `UploadPart`,
`CompleteMultipartUpload`, `AbortMultipartUpload`) on the objects, plus
`ListBucket` on the bucket itself. Nothing lists the bucket, but AWS S3 (and
services that copy its behaviour) answers a GET or HEAD of a missing key with
`403 AccessDenied` instead of `404` when the principal lacks `ListBucket`; the
adapter treats only `404` as "not here", so without that permission an object
that lives in the other store is reported as an error rather than read from it.

Use a bucket without versioning. A delete on a versioned bucket only writes a
delete marker, while the cleanup outboxes and the storage console take a
successful delete as the object being gone; the noncurrent versions would
then stay stored and billed with nothing tracking them. If versioning cannot
be turned off, add a lifecycle rule that expires noncurrent versions promptly.
On a bucket shared with Git, scope that expiration to ordinary object prefixes
as described in [Hosted Git storage configuration](hosted-git.md#storage-configuration).
Never apply a bucket-wide expiration rule to `git/` or `git-lfs/`.

Uploads stream each part straight from the browser request to the service with
an unsigned payload (`x-amz-content-sha256: UNSIGNED-PAYLOAD`). This has been
verified against MinIO, and R2 and AWS S3 document support for it; check
another provider accepts it before relying on it. Configure the bucket to abort
incomplete multipart uploads after 7 days, matching the R2 lifecycle rule that
`vp run verify:r2-lifecycle` checks, so that an upload id whose owner never
returned is not paid for indefinitely.

Remote-control file transfers use the `remote-transfer/` prefix as short-lived encrypted
fallback storage. Configure a one-day expiration rule for that prefix too: `apps/web/r2-lifecycle.json`
contains it for R2, and the S3-compatible bucket needs the equivalent prefix-scoped lifecycle
rule. Receivers delete objects after completion; this rule bounds abandoned transfers. An account
can upload 10 GiB in 24 hours; further uploads get `429` with `Retry-After` until that window ends.

### Switching providers

`BEUTL_STORAGE_PROVIDER` only decides where new objects are written. When the
other provider is configured as well (the `BEUTL_R2_BUCKET` binding for R2,
the `BEUTL_S3_*` values for S3), an object the primary does not hold is read
from the other store, and a delete is issued to both. Objects stored before
the switch therefore stay reachable without being copied: to move new uploads
to S3 while existing files keep coming from R2, set `BEUTL_STORAGE_PROVIDER=s3`
and leave the R2 binding in place. The same rule covers moving back.

A read that misses the primary costs one extra request, so move the old
objects across and remove the other provider's configuration once the
transition is over. `/admin/storage` in the admin console lists files with the
store each object was found in, moves a single file, and moves files in bulk
from the oldest onwards; each bulk run is bounded and resumes from where the
previous one stopped. A move holds a lease on the File record for its
duration (the same file cannot be moved from two places at once), copies the
object, checks the copy's size against the File record, and only then
deletes the source; each moved file is written to the audit log. An S3 endpoint
or bucket enables fallback validation, so incomplete connection settings remain
an error. Remove both `BEUTL_S3_ENDPOINT` and `BEUTL_S3_BUCKET` when retiring the
S3 fallback; credentials alone do not enable it.

Multipart uploads in flight at the moment of the switch belong to the old
store. Their completion and abort are retried against it when the primary
does not know the upload id, but a part cannot be resent, so a browser that
was mid-upload sees that upload fail and the user has to start it again;
the new upload then goes to the primary.

## Image delivery

The Web Worker uses its `IMAGES` binding to resize store icons and screenshots,
and storage thumbnails and previews, directly from the configured object store. Deploy the binding in
`apps/web/wrangler.jsonc` together with the application. Cloudflare Images
transformations must be available on the account; see the
[Images binding documentation](https://developers.cloudflare.com/images/optimization/binding/)
for setup and billing.

### Free-only activation

The operator confirmed that this deployment uses **Images Free**.
The checked-in `apps/web/wrangler.jsonc` therefore sets
`BEUTL_IMAGE_FREE_TRANSFORMS_ENABLED=true`, enabling transformations on the
next deployment. The application still disables transformations whenever the
variable is absent or not exactly `true`. When enabled, only GET and HEAD requests to
the content route receive the Images binding. The generic `/_next/image`
optimizer always receives no binding, so arbitrary Next.js width and quality
combinations cannot consume the shared quota. Original image delivery and the
byte cache remain available.

To disable transformations, set the variable to `false` in the Wrangler
configuration. This flag is now managed in source and applied by deployment;
`keep_vars` preserves other remotely managed variables.

Before setting that variable, confirm **Images Free** in the account's
Cloudflare Images subscription settings. The zone's Free/Pro plan and the
Workers plan do not identify the Images plan. Do not enable it with Images
Paid or legacy paid image resizing when the budget for transformations is zero.
The variable records the operator's confirmation; it cannot switch plans or
enforce a free limit on a Paid account.

Images Free includes 5,000 unique transformations per calendar
month. The same source and parameters count once within that month. Once the
free limit is reached, new transformations fail with error `9422`; the content
route catches the failure and serves the original image. The Worker isolate
then pauses transformations across files and presets for five minutes, without
repeated calls or error logs. The next request after that interval permits one
recovery probe; concurrent requests use originals until it finishes. A quota
failure pauses for another five minutes, and other recovery failures delay the
next probe for 30 seconds. Cold isolates probe independently. Already cached
variants remain available after the file's live access check. Images Free
does not charge for overages. On Images Paid, the first 5,000 are included and
the excess costs $0.50 per 1,000 unique transformations. See
[the current Images pricing](https://developers.cloudflare.com/images/pricing/).

This implementation keeps originals outside Cloudflare Images, so its Images
cost metric is transformations, not Images Stored or Images Delivered.
Object storage, database, and Worker costs are separate. The 24-hour byte
cache reduces repeated storage reads and encoding, but extending that cache
does not reduce monthly unique transformation charges by itself. AVIF inputs
are served unchanged because AVIF input decoding requires Enterprise. Images
Free never attempts that conversion; see
[supported input formats](https://developers.cloudflare.com/images/get-started/limits/#input-formats).

### Presets and access checks

Image elements request `/api/contents/<fileId>?image=<preset>`. Eight fixed
presets are accepted: `icon-64`, `icon-128`, `screenshot-320`,
`screenshot-640`, `thumbnail-320`, `thumbnail-640`, `preview-1024`, and
`preview-2048`. They produce WebP at quality 85, preserve the aspect ratio
and transparent pixels, and do not upscale. The transform explicitly sets a
transparent background; see
[the Images background parameter](https://developers.cloudflare.com/images/optimization/features/#background).
The versioned cache key and ETag change with these encoding settings, so old
opaque variants are not reused. Consumers with a fixed CSS size select a 1x
or 2x version
through `srcset`. The storage preview dialog requests the largest preview
preset without a density descriptor, preserving intrinsic dimensions when
the source is smaller than that preset or a transformation falls back.
The first screenshot loads immediately; the remaining screenshots and list
icons use lazy loading. Storage cards and the details pane use thumbnails;
the preview dialog uses previews.

The Worker caches anonymous GETs of publicly accessible inline images up to
10 MiB using the [Cloudflare Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/).
The edge lifetime is 60 seconds for `PUBLIC` images and seven days for
`DEDICATED` images used as published package logos, screenshots of published
packages, or profile icons. The original URL and each preset have separate
entries. A hit skips Next.js, the database, and object storage.
After deletion, unpublishing, a visibility change, or replacement, an existing
entry can serve the previous image until its original lifetime expires. The next miss
checks current access. Browsers must revalidate before reuse. Requests with
credentials, explicit cache directives, an Origin or Range header, and
downloads go through the content route.

The route also caches image bytes for 24 hours, keyed by the source object,
hash, and, for transformed images, preset version. The route checks the
current File access policy before reading this internal cache or returning 304.
Variant validators are checked only against cached or successfully generated
WebP bytes; an uncached variant must not return 304 before its encoding is known.
If a public transformation falls back, the route checks the original ETag
and can return 304. The preset stays out of the edge cache until a transformation
succeeds, so requests can pick up the WebP when the service or quota recovers.
HEAD checks the same access policy without fetching or transforming bytes. It
returns cached-variant metadata when available and known-original metadata
when optimization is unavailable or paused. For an uncached eligible variant,
it omits representation headers that depend on the eventual encoding/fallback
decision, as permitted by
[RFC 9110 section 9.3.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.3.2).
Private and paid images are transformed only after authenticating the caller
and checking the current owner or purchase, and retain `no-store` even on
cache hits. Their bytes are reused only in the Worker's internal named cache;
they never return 304. Do not add a CDN rule that bypasses these access checks.

Download, open-original, and editing-input URLs still request the original
without a preset. Range requests, unsupported image types, and originals over
10 MiB retain the existing delivery path. If the Images binding is absent
in local development or a transformation fails, the route serves the original
image with its original content type and validator. No database migration or
object rewrite is required.

## Admin authentication and session sharing

The admin console can share the Better Auth session with the Web app through
`crossSubDomainCookies`. Session sharing is enabled only when
`BETTER_AUTH_COOKIE_DOMAIN` is set.

- Leave `BETTER_AUTH_COOKIE_DOMAIN` unset during local development. Each
  Worker then uses a host-only session cookie and does not share sessions.
- In production, set it to the narrowest domain covering both Workers:
  `beutl.beditor.net`.
- Do not use `beditor.net`. That would send the session cookie to unrelated
  hosts below the root domain.
- Configure the same `BETTER_AUTH_SECRET` and Google/GitHub OAuth client IDs on
  the Web and admin Workers.
- Register OAuth redirect URIs for `admin.beutl.beditor.net` with each provider.
- Restrict admin access with the comma-separated user IDs in `ADMIN_USER_IDS`.

Adding a `Domain` attribute does not replace an existing host-only cookie; the
browser can send both entries during rollout. Explicitly expire existing
host-only session cookies when enabling session sharing.

## Billing

### Worker settings

The Web Worker requires:

- `STRIPE_SECRET_KEY`, used by checkout, the webhook and the scheduled billing
  reconcilers
- `STRIPE_ENDPOINT_SECRET`, used to verify webhook deliveries
- `STRIPE_BILLING_PORTAL_CONFIGURATION_ID`, pointing to an active portal
  configuration that disables price switching and cancels at period end
- the storage Prices listed under [Storage plan](#storage-plan)

Without `STRIPE_SECRET_KEY`, the Web Worker's scheduled billing reconcilers
fail and compensating refunds stop being issued.

The admin Worker uses its own `STRIPE_SECRET_KEY` to close the Stripe customer
when it deletes an account and to resume a stuck package refund. Both fail
without it; the other pages do not need it.

### Promotion codes

Subscription Checkout Sessions accept active Stripe promotion codes. Create and
constrain them in the Stripe Dashboard; package-store checkout does not accept
them.

### Stripe webhook events

The Stripe webhook endpoint must receive these events:

- `customer.subscription.created`, `customer.subscription.updated`, and
  `customer.subscription.deleted`
- `invoice.paid` and `payment_intent.succeeded`
- `charge.refunded`, `refund.created`, `refund.updated`, and `refund.failed`
- `charge.dispute.created`, `charge.dispute.updated`,
  `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, and
  `charge.dispute.funds_reinstated`

An event for a subscription of no known plan, such as a former AI Pro
subscription, is acknowledged with a warning in the log and changes nothing.

### Storage plan

The storage plan is a Stripe subscription. Every plan lives in the same tables:
`Subscription` and `SubscriptionCheckoutAttempt` are keyed by
`(userId, planId)`, and a plan that sells several sizes records the size in
the `tier` column (`BillingOffer.tier` for the Price, `Subscription.tier` for
the contract). The webhook, checkout, portal sync, refund holds, cleanup
reconciler, and account deletion take the plan from `metadata.planId` and run
the same code for every plan; the plan registry is `SUBSCRIPTION_PLANS` in
`packages/core/src/subscription-plans.ts` and the Stripe-side Price mapping is
`apps/web/src/lib/stripe/subscription-plans.ts`.
Adding a tier means adding its id to the registry and its Price to that mapping,
not new tables. Adding a whole plan also needs its id in the
`BillingOffer_kind_check` and `StripeCheckoutCleanup_kind_check` constraints (see
[Billing and storage migrations](billing-storage-migrations.md)).

The Web Worker requires one monthly recurring Price per storage tier:

- `STRIPE_STORAGE_PRICE_ID_100GB`
- `STRIPE_STORAGE_PRICE_ID_200GB`
- `STRIPE_STORAGE_PRICE_ID_1TB`
- `STRIPE_STORAGE_HISTORICAL_OFFERS`, containing immutable
  `priceId:productId:tier` triples for rotated storage Prices

Only these Prices can grant storage entitlement. The tier of record is always
resolved from the Price (`BillingOffer.tier`); the `tier` metadata on a
subscription is informational. All Prices must share one currency. The desktop API uses the same Web configuration.

Tier quotas are code constants in `packages/core/src/storage-plan.ts`
(100 GiB, 200 GiB, 1 TiB; 100,000 files) and are not configurable from the
admin console. The free quota stays 1 GiB / 10,000 files. A single upload is
capped at 10,000 multipart parts of 16 MiB (160,000 MiB, about 156 GiB)
regardless of tier.

Tier changes are made by the `changeStorageTier` action, not through the
customer portal: the subscription item is switched with
`proration_behavior: always_invoice` and `payment_behavior:
error_if_incomplete`, so the difference is charged immediately and a declined
or 3DS-gated card leaves the subscription unchanged. Keep the portal
configuration as described above (cancel at period end, no price switching); the
storage row cancels through the portal's `subscription_cancel` deep link for its
own subscription id.

When a storage subscription lapses while the account is over the free quota,
existing files remain readable, downloadable, and deletable. Only new uploads
are refused until the account is back under quota or subscribes again.
Nothing is deleted automatically.

A refunded or disputed storage invoice places a `SubscriptionEntitlementHold` on
the storage subscription only.

## Removal of the AI service

The AI service, the AI Pro plan and credit top-ups ended in December 2026. An
installation that ran them has to do the following, in this order:

1. Check that nothing is open. The new releases no longer poll AI jobs, follow
   AI Pro subscriptions or refund top-ups, so the release that runs now has to
   settle them. Run the `DO` block of
   `20261223000000_require_settled_ai_billing/migration.sql` against the
   database: it changes nothing, and names what is still open.
2. Deploy the Workers. The new releases do not touch the AI tables, and run on
   the schema from before the migrations.
3. Apply the two migrations with `vp exec prisma migrate deploy` from
   `packages/db`:
   - `20261223000000_require_settled_ai_billing` makes the same check again. If
     something was opened in the meantime, settle it in Stripe and in the
     database, run
     `vp exec prisma migrate resolve --rolled-back 20261223000000_require_settled_ai_billing`,
     and deploy the migrations again.
   - `20261223010000_remove_ai_service` drops the AI tables and deletes the AI
     Pro rows. **It cannot be undone.** If it stops half-way, fix the reported
     cause, mark it as rolled back in the same way and deploy it again.

   From here on, do not roll a Worker back to a release from before the removal:
   those read `AiJob` in every storage quota check.

4. Remove what a deployment leaves behind:
   - the `beutl-ai-images` Worker. No release binds to it any more, but only
     `wrangler delete` or the dashboard removes it;
   - the Secrets Store entries `AI_IMAGE_WORKER_JWT_SECRET`,
     `OPENROUTER_API_KEY`, `OPENROUTER_WEBHOOK_SECRET` and
     `VERCEL_AI_GATEWAY_API_KEY`, and the provider keys themselves;
   - the variables `STRIPE_PRO_PRICE_ID`, `STRIPE_PRO_HISTORICAL_OFFERS`,
     `STRIPE_CREDIT_PRICE_ID`, `OPENROUTER_REQUEST_TIMEOUT_MS` and
     `VERCEL_AI_GATEWAY_REQUEST_TIMEOUT_MS`, which `keep_vars` preserves on the
     Web and admin Workers;
   - the AI Pro and credit Prices in Stripe, by archiving them. Past invoices
     and subscriptions stay in Stripe.

Pictures and videos that the service made remain as private files of their
account, under `ai/` object keys, and count toward its storage quota like any
other file. Transcripts and translations are deleted 30 days after they were
made, as before.

Beutl 2.0.0-preview.8 to preview.23 still call the service. For them
`/api/v3/ai/*` answers `410` with `aiServiceDiscontinued`, and
`GET /api/v3/user/entitlements` and `POST /api/v3/user/ai-availability` answer
that every AI operation is unavailable. Keep these answers while those versions
are in use.

## Desktop usage report

The administrator-only `/[lang]/admin/usage` page reads usage summaries from
Grafana Tempo. Set these on **the admin Worker** (or its local server environment):

| Variable              | Value                                                                   |
| --------------------- | ----------------------------------------------------------------------- |
| `GRAFANA_TEMPO_URL`   | HTTPS Tempo query base URL, including `/tempo` if required by the stack |
| `GRAFANA_TEMPO_USER`  | Grafana Cloud Traces tenant/user ID                                     |
| `GRAFANA_TEMPO_TOKEN` | Secret access-policy token with `traces:read` for that stack            |

Create `GRAFANA_TEMPO_TOKEN` in Secrets Store; its Admin binding is enabled.
Keep it out of source, public variables and browser bundles. The page checks `requireAdmin` before any
query. No browser calls Grafana directly. Missing configuration, failed/partial
queries and a valid empty report are displayed as different states.

The existing desktop OTLP trace pipeline must retain the `Beutl.Usage` source and
`beutl.usage.*` attributes, and Tempo must support
[TraceQL metrics](https://grafana.com/docs/tempo/latest/metrics-from-traces/metrics-queries/).
The report uses [`GET /api/metrics/query_range`](https://grafana.com/docs/tempo/latest/api_docs/#traceql-metrics).
No database migration or new ingestion endpoint is required. Existing versions
without usage schema v1 will not populate the report.

Each span summarizes occurrences accumulated in the app. Queries therefore sum
`span.beutl.usage.count` and `span.beutl.usage.duration_ms`; counting spans would
undercount actions. Feature counts and durations are grouped by event, tool,
feature and outcome. A separate query groups session starts by event, OS and app
version; feature queries exclude session starts so they are never counted twice.
This keeps each query within Tempo's five-attribute grouping limit. Each 24-hour
window uses three queries, with no more than two requests in flight.
Reports show complete five-minute/hourly buckets (up to one hour behind)
and split a seven-day selection into disjoint 24-hour requests. Retention and
sampling still constrain observations; configure retention for the desired range
and avoid sampling these summaries if counts are to be comparable.

Tab openings include restored layouts. Tab interactions, button actions,
commands, settings, committed edits and property edits are separate measurements:
one user action can appear in several of them. Effect inventory is once per enabled
type per editor lifetime. Session starts are not unique users, and running time
includes idle time. No identifying event payload or user-entered content is sent by
the detailed usage collector. The published telemetry policy lists this scope.

The **Error logs** tab (`?tab=errors`) reads the existing Beutl logs from Grafana
Loki, independently of the Tempo usage report. Set these on the admin Worker:

| Variable             | Value                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| `GRAFANA_LOKI_URL`   | HTTPS Loki query base URL, without `/loki/api/v1` (for example `https://logs-prod-xxx.grafana.net`) |
| `GRAFANA_LOKI_USER`  | Grafana Cloud Logs tenant/user ID                                                                   |
| `GRAFANA_LOKI_TOKEN` | Secret access-policy token with `logs:read` for that stack                                          |

Create `GRAFANA_LOKI_TOKEN` in Secrets Store; its Admin binding is enabled.
The same administrator guard runs
before querying; credentials and raw upstream errors are never sent to the
browser. No additional desktop collector or database migration is needed.

The tab queries [`GET /loki/api/v1/query_range`](https://grafana.com/docs/loki/latest/reference/loki-http-api/#query-logs-within-a-range-of-time)
for `{service_name="Beutl"} | detected_level=~"error|fatal|critical"`.
Severity filters apply at Loki, before the result limit. Unlike usage aggregates,
the selected rolling period includes the current hour. Up to 200 newest records
are grouped by template, source and exception type, with severity counts,
OS/version, diagnostic fields, and stack traces (including stdout-relay traces
inside `Message`). Log timestamps are shown in JST. Counts describe the fetched
records; a notice identifies truncated results and their covered period.
Only the selected tab fetches data. Missing Loki configuration or a failed query
does not prevent viewing usage statistics. IP, location and instance metadata
are excluded from the report.

Validate locally with `vp test tests/contract/desktop-usage*.test.ts tests/contract/desktop-errors*.test.ts`
and `vp run --filter @beutl/admin typecheck`. Deploying this code does not itself
configure Grafana credentials or change backend retention/sampling.

## Mobile preview

Beutl serves the receiver as a localized Next.js page at `/preview/<room>/<session>`.
The desktop connects out to the same Worker for pairing, signaling and playback
controls. Video (VP8 or 10-bit VP9) and audio (Opus) travel over encrypted WebRTC;
media is not sent through the Durable Object. Desktop and Web releases must use
the same signaling protocol (`configure`, `connectionId`, `offer`, `answer`, `candidate`).

The viewer tries host candidates for 3 seconds, STUN-assisted direct connectivity
for 6 seconds, then TURN with relay-only ICE for 15 seconds. STUN discovers public
addresses; it does not relay media. Each attempt replaces the peer connection and
has a new ID so delayed signaling cannot affect the next attempt. A failed final
attempt retries with backoff. These limits include signaling/setup time.

`apps/web/wrangler.jsonc` binds both `PREVIEW_TURN_KEY_ID` and
`PREVIEW_TURN_API_TOKEN` from the existing account Secrets Store. Before deploying,
create entries with those exact names and the `workers` scope. Use a Cloudflare
Realtime TURN key ID and its API token, not an account-wide token. For example,
from `apps/web`, run the following commands and enter each value at the prompt:

```sh
vp exec --filter @beutl/web wrangler secrets-store secret create de6d4a1dd7db4471aef97c1e0db1ee05 --name PREVIEW_TURN_KEY_ID --scopes workers --remote
vp exec --filter @beutl/web wrangler secrets-store secret create de6d4a1dd7db4471aef97c1e0db1ee05 --name PREVIEW_TURN_API_TOKEN --scopes workers --remote
```

For local Worker development, omit `--remote`. Both string secrets and binding
objects with `get()` are supported. These two values are resolved only when a
paired viewer reaches the TURN stage, never copied to `process.env` or returned
to clients. The room caches the generated short-lived ICE credentials until its
four-hour expiry. New rooms read the current store values, allowing rotation.
Missing secrets or provisioning errors affect TURN only: LAN/STUN setup and other
pages still work. The viewer reports the failure and permits retry.

The packaged libdatachannel/libjuice backend uses UDP for TURN on the desktop.
Desktop networks that block all outbound UDP are not supported by this backend;
TCP/TLS TURN URLs remain available to browsers. Test a LAN connection, a direct
connection across networks and a relayed connection before production rollout;
passing local tests does not verify the account's deployed TURN credentials.

The 100 ms playhead updates use a WebRTC DataChannel, not the Durable Object.
The signaling sockets use the Hibernation API; they have no application heartbeat
or periodic storage writes. Protocol ping/pong is handled by Cloudflare without
waking the object. Session creation, pairing, negotiation, playback commands and
revocation still invoke it. Hibernation-eligible idle time is not duration-billed,
but requests, handler execution and storage operations can be billed; see
[Cloudflare's pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/).
Stopping a session removes its stored data and expiry alarm. A still-active
creation-rate counter is retained only until its one-minute window ends, when a
single cleanup alarm deletes the remaining data. TURN bandwidth is a separate
service charge; avoiding DO traffic does not make TURN usage free.

## Email authentication and sender logo (BIMI)

Web and Admin send mail from `noreply@notifications.beditor.net` through Resend.
Its SPF record (`send.notifications`) and DKIM key
(`resend._domainkey.notifications`) are in the `beditor.net` zone in Cloudflare
DNS. That zone also carries iCloud Mail for `beditor.net` and `mail.beditor.net`,
so a change to `_dmarc.beditor.net` affects that mail too.

[BIMI](https://bimigroup.org/) shows
[`bimi-logo.svg`](../apps/web/public/img/bimi-logo.svg) next to the sender name.
Receivers look for it only when DMARC is enforced on both the sending domain and
`beditor.net`, so set it up in this order:

1. Enable **Email > DMARC Management** in the Cloudflare dashboard. It adds a
   report address (`rua`) to `_dmarc.beditor.net`. Keep `p=none` until the reports
   show that every legitimate sender passes.
2. Change the policy to `p=quarantine`. Subdomains inherit it. Do not add
   `sp=none`, which rules BIMI out.
3. Deploy Web and check that the logo URL answers `200` with `image/svg+xml`.
4. Add the BIMI record.

| TXT record                                | Value                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------- |
| `_dmarc.beditor.net`                      | `v=DMARC1; p=quarantine; pct=100; rua=<the addresses already in place>` |
| `default._bimi.notifications.beditor.net` | `v=BIMI1; l=https://beutl.beditor.net/img/bimi-logo.svg;`               |

RFC 9989 retired `pct`, but [Google](https://knowledge.workspace.google.com/admin/security/set-up-bimi)
and [Apple](https://support.apple.com/guide/business/abcb22cbade5/web) still ask
for `pct=100`.

The logo must keep to the SVG Tiny PS profile, so do not run it through an SVG
optimizer. `tests/contract/bimi-logo.test.ts` catches the common breakages but is not
a full validator: check a replaced logo against the
[BIMI Group's schema](https://bimigroup.org/resources/SVG_PS-latest.rnc.txt) too, for
example with `jing -c`. Receivers cache the image: publish a changed logo under a new
file name and update the record.

### Mark certificates

Yahoo Mail can show the logo without a certificate. Gmail needs a Common Mark
Certificate (CMC) or a Verified Mark Certificate (VMC), and Apple Mail
[needs a VMC](https://resend.com/docs/dashboard/domains/bimi).

- A CMC needs no trademark. The
  [issuance rules](https://bimigroup.org/resources/VMC_Requirements_latest.pdf)
  (section 3.2.16.1) instead require the same logo to have been on the same domain
  at least 12 months earlier, and accept only archive.org as proof. The current logo
  went live on 2026-12-09 and was first archived on 2026-12-26, so a CMC is possible
  from 2027-12-26. The proof is
  [a page of the docs site](https://web.archive.org/web/20261226082235/https://docs.beutl.beditor.net/ja)
  and [the image on `beutl.beditor.net`](https://web.archive.org/web/20261226081544/https://beutl.beditor.net/img/logo_mark.png);
  archived pages of `beutl.beditor.net` itself end in an error screen, because the
  archive cannot replay their ES modules. Changing the logo starts the 12 months again.
- A VMC needs the logo to be a registered trademark.

Both are issued to registered organizations, and only some sole proprietors
qualify. Ask the issuer before paying for a trademark or a certificate. Once
issued, host the PEM file over HTTPS and append `a=<its URL>;` to the BIMI record.
