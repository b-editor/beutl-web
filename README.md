# beutl-web

The monorepo behind Beutl's marketplace, account and developer dashboards,
checkout flows, admin console, and desktop-facing APIs.

The Web and admin applications use Next.js App Router. Desktop APIs use Hono,
with Prisma and CockroachDB for persistence. Production workloads run on
Cloudflare Workers.

## Repository layout

| Path                | Package               | Purpose                                                                     |
| ------------------- | --------------------- | --------------------------------------------------------------------------- |
| `apps/web`          | `@beutl/web`          | Public site, account and developer dashboards, authentication, and checkout |
| `apps/admin`        | `@beutl/admin`        | Administrative console                                                      |
| `apps/nuget-server` | `@beutl/nuget-server` | NuGet protocol and package distribution at nuget.beditor.net                |
| `packages/api`      | `@beutl/api`          | Shared server services and desktop HTTP APIs (`@beutl/api/app`)             |
| `packages/core`     | `@beutl/core`         | Framework-independent domain logic                                          |
| `packages/db`       | `@beutl/db`           | Prisma client and data-access helpers                                       |
| `packages/email`    | `@beutl/email`        | Server-only email delivery                                                  |
| `packages/i18n`     | `@beutl/i18n`         | Translations and locale resolution                                          |
| `packages/next`     | `@beutl/next`         | Shared Next.js server helpers                                               |
| `packages/ui`       | `@beutl/ui`           | Shared UI components                                                        |
| `tests/contract`    | —                     | Golden and external-contract tests                                          |
| `tests/integration` | —                     | Tests that use CockroachDB or live provider data when enabled               |

HTTP routes are composed through `@beutl/api/app`; shared services use
`@beutl/api` or a focused subpath such as `@beutl/api/response-body`.
See [the module boundary decision](docs/adr/0003-separate-http-composition-from-services.md)
for dependency direction and the next refactoring priorities.

## Getting started

Install the [Vite+ CLI](https://viteplus.dev/guide/) (`vp`). It runs the
Node.js version in [`.nvmrc`](.nvmrc) and the pnpm version declared in
[`package.json`](package.json), and downloads them when they are missing.

```bash
vp install
cp apps/web/.env.sample apps/web/.env.local
vp run dev
```

Fill in the values needed for the flow you are developing. The public Web app
runs at `http://localhost:3000`.

To run the admin console at `http://localhost:3001`:

```bash
cp apps/admin/.env.sample apps/admin/.env.local
vp run dev:admin
```

Local environment files and Wrangler `.dev.vars` files are ignored by Git and
must not be committed.

The workspace root's `postinstall` generates the shared Prisma Client once after
dependency installation. Keep this hook at the root: per-app hooks run in parallel
and would write to the same generated client. The generator uses a temporary schema
and leaves `packages/db/prisma/schema.prisma` unchanged.

`packages/db` owns the Prisma schema, migration history, configuration, and CLI.
Run `vp run --filter @beutl/db generate` to regenerate the shared client, or
`vp exec --filter @beutl/db prisma validate` to validate the schema. Direct Prisma
commands run from this package and load its `.env`; `migrate:fresh-cockroach`
retains its existing `apps/web/.env` loading.

## Common commands

| Command            | Purpose                                                                     |
| ------------------ | --------------------------------------------------------------------------- |
| `vp run dev`       | Start the public Web app                                                    |
| `vp run dev:admin` | Start the admin console                                                     |
| `vp run build`     | Build both Next.js apps and the NuGet Worker, and type-check the shared API |
| `vp lint`          | Lint the whole workspace                                                    |
| `vp fmt`           | Format the whole workspace (`vp fmt --check` only reports)                  |
| `vp run typecheck` | Type-check every workspace that defines a type-check script                 |
| `vp test`          | Run the Vitest contract and integration suites                              |
| `vp test watch`    | Run Vitest in watch mode                                                    |
| `vp run preview`   | Build and preview the public Cloudflare Worker locally                      |

`vp run <script>` runs a `package.json` script, and `vp lint`, `vp fmt` and `vp test`
read their settings from [`vite.config.ts`](vite.config.ts). `vp run` passes every
argument after the script name to the script, including a `--` separator, so
leave the separator out. To start the Web app on another port, set `PORT`, as
in `PORT=3100 vp run dev`.

Commits that only reformat code are listed in
[`.git-blame-ignore-revs`](.git-blame-ignore-revs). GitHub's blame view skips them;
run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once to skip them in a
local `git blame` as well.

CockroachDB integration tests require `TEST_DATABASE_URL` pointing to a disposable
local database initialized through the fresh CockroachDB migration command. The
test user must be able to create and drop databases; migration tests also create
their own fixtures and apply migration SQL separately. CI uses CockroachDB v26.2.8.
With a local server running:

```bash
cockroach sql --insecure --host=127.0.0.1:26257 --execute='CREATE DATABASE beutl_test'
export TEST_DATABASE_URL='postgresql://root@127.0.0.1:26257/beutl_test?sslmode=disable'
FRESH_COCKROACH_DATABASE_URL="$TEST_DATABASE_URL" vp run --filter @beutl/web migrate:fresh-cockroach
vp test tests/integration --maxWorkers=2 --testTimeout=60000 --hookTimeout=120000
```

Without `TEST_DATABASE_URL`, database tests are skipped.

## NuGet packages

The store shows development libraries and SDKs when its **SDK**
filter is selected (`/en/store?type=development` or `/ja/store?type=development`).
The default store listing contains user extensions, materials and templates.
The former `/[lang]/packages` listing redirects to this filter, retaining search
and pagination; SDK package details remain at `/[lang]/packages/[name]`.
Both use `https://nuget.beditor.net/v3/index.json` for NuGet distribution.
Create an expiring read or push API key under **Developer console → API keys**
(`/[lang]/dashboard/developer/api-keys`). Repository access keys are managed
separately, under **Account → Security → Repository API keys**.

```sh
dotnet nuget push package.nupkg --source https://nuget.beditor.net/v3/index.json --api-key <API_KEY>
```

GitHub Actions can publish without a stored key (Trusted Publishing). Add the
repository and workflow file under **Developer console → API keys**, then
exchange the job's OIDC token for a push key that lasts one hour. The
`NuGet/login` action does this when it is pointed at this server:

```yaml
permissions:
  contents: read
  id-token: write
steps:
  - uses: NuGet/login@v1
    id: login
    with:
      user: <PROFILE_NAME>
      token-service-url: https://nuget.beditor.net/api/v2/token
      audience: https://nuget.beditor.net
  - run: dotnet nuget push package.nupkg --source https://nuget.beditor.net/v3/index.json --api-key "${{ steps.login.outputs.NUGET_API_KEY }}"
```

`POST /api/v2/token` follows the protocol of nuget.org. A workflow is matched by
its repository, file name and, when one is set, environment. The repository is
also pinned to its numeric GitHub IDs: at once when it is public, and otherwise
by the first push, which must happen within seven days. Each OIDC token works
once, and `pull_request_target` runs are refused. The keys can publish all
packages of the account, or only the package IDs set with the workflow.

Push publishes a new release immediately. A new ID creates a development
package; create user packages in the dashboard first. Push accepts `.nupkg`
archives up to 50 MiB. Web uploads also verify the manifest ID/version.
`dotnet nuget delete` unlists a version but leaves exact-version restores working;
POST to the same publish-resource URL relists it. Web unpublishing removes public
access. Neither action permits replacing a previously published version.
Currently unpublished Web releases remain editable when the schema is applied.

For purchased packages, configure a NuGet source credential with any nonempty
username and an API key as its password (Basic authentication). Purchasing and
browser authentication remain on Beutl Web. Store downloads redirect to NuGet
with a short-lived, file-bound ticket; the Worker rechecks purchase access.
Run the separate local Worker with `vp run dev:nuget-server`.

After applying the NuGet schema migrations and before the manual cutover, run
`vp run --filter @beutl/nuget-server backfill:metadata` with `DATABASE_URL`,
`BEUTL_STORAGE_PROVIDER=s3`, and the `BEUTL_S3_*` credentials for the existing
package bucket (R2 supports an S3 endpoint). The command resumes from uncached
published releases; invalid archives are logged and excluded, while storage or
cache failures leave the command unsuccessful and can be retried. Use
`vp run --filter @beutl/nuget-server backfill:metadata --check` to verify completion
without reading storage. NuGet search and the SDK store count and paginate only
validated metadata, so run this backfill before making the registry public.

## Landing-page films

The landing page (`apps/web/src/components/landing`) is led by films, and parts of Beutl come
in over them while the page scrolls. Both are generated in
[beutl-demos](https://github.com/b-editor/beutl-demos/tree/main/landing), from projects of
Beutl. After a change to Beutl's UI, this makes the screens again in every language:

```bash
python3 scripts/landing.py screens --web /path/to/beutl-web
```

And this makes the films again, after a change to one of the projects:

```bash
python3 scripts/landing.py films --web /path/to/beutl-web
```

The commands replace these files. Commit them together, and do not edit them by hand:

- `apps/web/public/film/` holds each film twice: AV1 in WebM (10-bit) and H.264 in MP4.
  Every frame of `light.mp4` is a key frame, because the reader scrubs it. `silk` has the
  original above the finished shot, and `print` has what the previews on its nodes show below
  its picture. The Worker serves the MP4 files, so their sizes are in
  `apps/web/src/lib/worker-video-range.ts`.
- `apps/web/public/img/landing/ui/<language>/` holds the screens of Beutl in that language,
  as shapes that the app itself drew, not as screenshots. `editor.svg` and `editor.json`
  are the pieces that come together while the page scrolls. The other JSON files are what
  moves on the screen with the same name: with a film, or while somebody uses a panel. Those
  of `effects`, `effects-narrow` and `easings` hold the entries of the library.
- `apps/web/public/img/landing/ui/effects/` and `ui/agent/` hold the pictures on those
  screens, which are the same in every language.
- `apps/web/src/components/landing/screen-layout.json` says how large the screens are, and
  where the panels and the pictures are on them.
- `apps/web/public/img/landing/map/` holds the measurements behind the map, one per
  channel: height, day of bloom, city lights and the two components of the normal.

`tests/contract/landing-film.test.ts` checks that a new set fits the code. The sources of
the footage and the data are credited at the end of the page (`creditsText`).

What the agent and the person say to each other on the screen of the agent is in
`landing/agent.json` of beutl-demos. Keep the `agent*` texts in sync with what it shows.

## Social cards

The pages of the packages, the SDK packages and the publishers have a card of their own,
drawn by `/api/og/<language>/<kind>/<name>` from what the page shows
(`apps/web/src/lib/social-card.ts` and `social-card-image.tsx`). Every other page has the
default picture of its language, `apps/web/public/img/og/<language>.jpg`. It is made from the
headline of the landing page and one of its screens, so make it again after either changes:

```bash
cd apps/web && vp run og-images
```

Commit the pictures together with `apps/web/src/lib/default-og-images.json`. Social networks
keep a picture for as long as its URL stays the same, so both kinds of URL carry a hash of
the content.

## Continuous integration and deployment

[GitHub Actions](.github/workflows/ci.yml) lints the workspaces, checks their formatting,
type-checks them, runs the Vitest suite (including module boundary checks), and runs the
CockroachDB integration suite against a disposable database on pull requests and pushes
to `main`.
Pull requests also build both Web and Admin with vinext and render pages
through the generated Workers in local workerd, without production credentials.
Run `vp run --filter @beutl/web check:runtime` or
`vp run --filter @beutl/admin check:runtime` after the corresponding build
(`vp run --filter @beutl/web build`).
Pull requests also run Lighthouse (mobile, median of three runs) against the
locally built Web Worker and upload the reports as an artifact. Results below
the thresholds in [Web performance](docs/performance.md) warn but do not fail
the job. Run `vp run --filter @beutl/web lighthouse` after building the Web
Worker to measure locally.
The same runtime checks run before deployment on `main`.
After tests and type checks pass on `main`, it builds and deploys
`beutl-nuget-server`, `beutl-web` (including desktop APIs), and
`beutl-admin` in that order using the existing deployment tooling. Web and Admin are built without Cloudflare
credentials. Immediately before each Worker deployment, the run's commit must
still match the head of `main`. A manual run on `main` also tests and deploys.

Set these repository secrets under **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN`: a token authorized to deploy Workers and access the
  configured R2, Hyperdrive, and Durable Object resources in the target account.
- `CLOUDFLARE_ACCOUNT_ID`: the target Cloudflare account ID.
- `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`: a fixed base64 AES key for the Web and
  Admin builds, created once with `openssl rand -base64 32`. Next derives
  Server Action IDs from it and from each file's path in the CI checkout, so
  an unchanged action keeps its ID across deployments and a page opened before
  a deploy can still call it. Changing the key invalidates every open page's
  actions once.

Keep application secrets and runtime variables configured in Cloudflare as
described in [Deployment configuration](docs/deployment.md). Database migrations
are separate release steps and are not run by this workflow.

### GitHub Actions dependencies

Action dependencies are pinned in [`.github/workflows/actions.lock`](.github/workflows/actions.lock)
using GitHub's [`gh actions-lock`](https://github.com/github/gh-actions-lock).
Workflow `uses` references use version tags; the lockfile records their exact
commits and repository identities.

With an authenticated GitHub CLI, install the extension, then regenerate and
verify the lockfile after adding a workflow or changing action dependencies:

```bash
gh extension install github/gh-actions-lock
gh actions-lock
gh actions-lock --verify
```

Commit workflow changes and the generated lockfile together. Do not edit the
lockfile by hand. The [CI workflow](.github/workflows/ci.yml) runs
`gh actions-lock --verify` on pull requests, pushes to `main`, and manual runs.
Deployment requires the lockfile verification job to pass.
Existing weekly Dependabot updates for GitHub Actions also update the matching
lockfile entries. See [GitHub's setup guide](https://docs.github.com/en/actions/how-tos/secure-your-work/lock-workflow-dependencies)
for updating the extension and re-locking moved references.

## Deployment

The public Web app and desktop APIs deploy together as `beutl-web`.
`packages/api` is shared application code, not a separate API Worker. The Web
entrypoint dispatches `/api/v{1,2,3}/*` before vinext so uploads remain streamed.

| Worker               | Routes                                        | Command                      |
| -------------------- | --------------------------------------------- | ---------------------------- |
| `beutl-web`          | `beutl.beditor.net/*`, including desktop APIs | `vp run deploy:web`          |
| `beutl-nuget-server` | `nuget.beditor.net/*` (API only)              | `vp run deploy:nuget-server` |
| `beutl-admin`        | `admin.beutl.beditor.net/*`                   | `vp run deploy:admin`        |

The `vp` commands use the [Vite+ CLI](https://viteplus.dev/guide/). Without a
global installation, run the same scripts through pnpm, such as
`pnpm run deploy:web` or `pnpm run deploy:admin`: the scripts call the `vp` that
the workspace installs with its `vite-plus` dependency.

Before deploying, read [Deployment configuration](docs/deployment.md) for
cross-Worker secrets, admin session sharing, and required Stripe webhook events. The single public deployment requirement is recorded
in [ADR 0002](docs/adr/0002-api-worker-split.md).

## Documentation

- [Deployment configuration](docs/deployment.md)
- [Hosted Git repositories](docs/hosted-git.md)
- [Web performance: Lighthouse measurements and CI](docs/performance.md)
- [ADR 0001: v1 account is the authentication backbone](docs/adr/0001-v1-account-is-the-auth-backbone.md)
- [ADR 0002: public Web/API deployment](docs/adr/0002-api-worker-split.md)
- [ADR 0003: separate HTTP composition from services](docs/adr/0003-separate-http-composition-from-services.md)
- [Billing and storage migrations](docs/billing-storage-migrations.md)
