# Hosted Git and large media

Hosted Git is an optional service in the public `beutl-web` Worker. It adds a private
Git remote and Git LFS storage in Backblaze B2. Existing Forgejo repositories
and desktop remotes remain in place; no migration is performed.

## Storage configuration

Git/LFS and ordinary File storage use the same `BEUTL_S3_*` connection
configuration and private bucket in each environment. Development and production
keep separate buckets and credentials. Git enablement and token signing are
configured independently of storage.
Git/LFS pins object versions, so its bucket must retain referenced versions.
It can share the environment's existing private File bucket when lifecycle
rules expire ordinary objects only, without matching `git/` or `git-lfs/`.
Backblaze applies every matching lifecycle rule; adding a more specific rule
does not override a bucket-wide expiration rule. Enable Git through the environment only after its
bucket, secrets and database schema are ready; deployments preserve that setting.

## Enablement

Apply `20261003000000_add_hosted_git` through the existing CockroachDB migration
procedure before enabling the API. Web (including its APIs) and admin must use that schema
because their account storage queries include Git usage. The migration adds
new tables and a storage admission counter; it does not import old repositories.
Apply `20261004000000_add_git_access_tokens` the same way before deploying the
access-token release; Git and LFS requests authenticate against its table.

Configure the Web Worker (`apps/web/wrangler.jsonc`) with a private B2 bucket and these values:

| Setting                      | Value                                                                    |
| ---------------------------- | ------------------------------------------------------------------------ |
| `BEUTL_GIT_ENABLED`          | `true` after configuration and validation                                |
| `BEUTL_S3_ENDPOINT`          | The bucket's HTTPS S3 endpoint                                           |
| `BEUTL_S3_REGION`            | The B2 region, such as `us-west-004`                                     |
| `BEUTL_S3_BUCKET`            | The private bucket name                                                  |
| `BEUTL_S3_FORCE_PATH_STYLE`  | `true` for path-style requests                                           |
| `BEUTL_S3_ACCESS_KEY_ID`     | Bucket-scoped application key ID (secret)                                |
| `BEUTL_S3_SECRET_ACCESS_KEY` | Application key (secret)                                                 |
| `BEUTL_S3_SESSION_TOKEN`     | Session token for temporary credentials, when required (optional secret) |

The key needs object read, write, list, version deletion and multipart operations
for `git/` and `git-lfs/`. Keep credentials in [Secrets Store](deployment.md#secrets-store) and ignored local
configuration. Web's Wrangler configuration enables the S3 access key bindings;
enable the session token binding only for temporary credentials. Presigned LFS upload URLs reveal the key ID and bucket name, not
the application key. The checked-in Web Wrangler configuration includes the SQLite Durable
Object binding/migration and leaves the feature disabled. Use Workers Paid for
the bundle size and bounded Git pack processing.

When sharing a bucket, ordinary File keys are lowercase UUIDs, files that the
former AI service made use `ai/`, and uploads use `storage-upload/`. Scope their noncurrent-version expiration
to the UUID first-character prefixes `0`–`9`, `a`–`f` (which also cover `ai/`)
and `storage-upload/`; remove the equivalent rule with an empty prefix.
Git prefixes retain versions and can abort unfinished multipart uploads after
seven days. Update these rules when introducing another ordinary key prefix.

Retain the existing five-minute API cron and Hyperdrive binding. Do not add an
age-based lifecycle rule that deletes noncurrent versions in these prefixes:
an LFS record can intentionally reference a noncurrent B2 `versionId`. Object
Lock or retention that prevents deletion will also prevent quota release.

## API routes

All Hosted Git endpoints are Hono routes in the shared `v3` API, served by the
Web Worker entry and by the Next.js `/api/v3` route alike:

- `/api/v3/repos` lists and creates repositories; `/api/v3/repos/:id` reads,
  renames, changes its kind and deletes one; `/api/v3/repos/:id/tokens` lists, creates
  (`{ name, scope }`) and, with `/:tokenId`, revokes access tokens. These use
  the desktop API JWT.
- `/api/v3/git/:id.git/` serves Git smart HTTP (`info/refs`, `git-upload-pack`,
  `git-receive-pack`) and Git LFS (`info/lfs/objects/batch`, object `download`,
  `verify` and `tus` uploads, and `info/lfs/locks/verify`). These use a
  repository access token.

Each repository has a `kind`: `project` or `media`. It is set when the
repository is created (`POST /api/v3/repos` with `kind`, defaulting to
`project`) or changed later with `PATCH /api/v3/repos/:id`. Beutl Desktop
publishes shared media folders as `media` repositories and keeps them out of
its project lists. The column comes with a migration that production needs
before the Web release; see
[Hosted Git repository kinds](deployment.md#hosted-git-repository-kinds).

The Web dashboard calls the same repository functions directly with the
signed-in account, without an API token.

## Using Beutl Desktop

Sign in to Beutl Desktop to use your Hosted Git repositories. In the
**Version Control** tab, use **Set Remote** or **Publish** to create a Beutl
repository or connect one you already own. Beutl creates the access token and
saves it through the OS credential helper. The Git remote URL contains only the
repository address. An existing `origin`, including one with only a push URL,
is preserved unless you explicitly change it.

The start screen's **Projects** list includes repositories from your Beutl
account. **Local copy** entries open directly. Select a **Cloud** entry to
choose where to clone it. **Clone Repository** on
the start screen and in the **File** menu also accepts a Git URL. Beutl opens
the `.bep` project it finds after cloning, or lets you pick one if there are
several.

For a project connected to Hosted Git, **Open on Web** opens its dashboard
page at the current branch. The history menu can open a specific commit on
the web.

In the dashboard, choose **Open in Beutl** from the repository detail page,
or the list’s actions or context menu. The link uses
`beutl://repo/open?id={repositoryId}` and includes a URL-encoded `ref` when
launched from a detail page showing a branch, tag, or commit. These are the
only link parameters. Beutl Desktop uses its signed-in account to open an
existing local project or prepare the repository for cloning.

## Access tokens

Create and revoke repository keys under **Account → Security → Repository API
keys**, and select the target repository when creating a key. NuGet keys are
managed separately in the developer console. Keys can also be created and
revoked directly in the repository's **Connection details** dialog, which
provides the clone URL and command.

Each repository can have up to 50 access tokens with `read` or `write` scope.
Tokens do not expire. Revoking a token, deleting its repository, or the
repository leaving the account that created the token stops it working. Only a
SHA-256 of each token is stored; the dashboard shows the secret once.

Git and Git LFS take the token from the remote URL as Basic credentials; the
user name is ignored:

```sh
git clone https://git:TOKEN@beutl.beditor.net/api/v3/git/REPOSITORY_ID.git
```

API clients may send `Authorization: Bearer TOKEN` instead. Last use is
recorded at most once an hour.

## Transfers and limits

Hosted pushes require one destination. Configure separate remotes for
additional destinations. External Git remotes retain their existing behavior.
Git and Git LFS must be installed on the client.

Git smart HTTP supports small project history: an 8 MiB push, 16 MiB of current
repository objects, 128 refs and 9,000 history objects.
Each incoming pack is also limited to 16 MiB of expanded data, counting delta
instructions, reconstructed objects and referenced stored base chains. Stored
ancestors also obey the 16 MiB per-object limit. Oversized or
malformed packs are rejected before indexing or storing the pack.
Delta reconstruction has a shared processing budget of 524,288 insert/copy
instructions across an incoming pack and its referenced stored chains. Each
delta's instructions are counted when it is validated and again when it is
reconstructed; a stored base chain is reconstructed once and cached for every
dependent, so a shared ancestor is not charged again. This is a hosted-service
compatibility limit, independent of Git's format and the byte limits: it bounds
validation work and per-instruction allocations during indexing. A pack that
exceeds the budget is rejected with HTTP 413.
Thin-pack base validation also shares a budget of 65,536 object-entry visits and
pack-index probes, including cached entries/indexes and stored delta chains.
This bounds searches across fragmented history; exceeding it returns HTTP 413
before quota reservation or pack storage. Bases supplied in the same pack,
including resolved delta results, are resolved locally before consulting stored
history. Missing bases and pack SHA-1 checksum mismatches return HTTP 400 before
indexing, quota reservation or pack storage.

Fetches negotiate with `multi_ack_detailed`, so a client receives only the objects its common history
with the server lacks. Track videos and other large media with Git LFS. An LFS
object can hold up to 312.5 GiB (10,000 tus parts of 32 MiB). A repository's
LFS data is bounded only by the account's plan quota and 10,000 objects.

Stock Git LFS uses the `basic` transfer, so pushing media needs no desktop app.
The batch response gives each object a presigned B2 PUT URL that signs its
`Content-Length` and `x-amz-checksum-sha256`; B2 stores the body only when both
match the LFS object. The URL is valid for up to an hour and never past the
upload reservation, after which Git LFS asks for a new batch. Its `verify`
action then checks the stored size and checksum, pins the B2 version and commits
the account reservation. B2 limits a single PUT to 5 GB, so larger objects need
the desktop's `beutl-tus` transfer. B2 has no conditional PUT, so repeating a PUT
before its URL expires can leave identical extra versions until the next version
sweep. For the same reason, an upload that is discarded while such a URL is valid
keeps its reservation until an hour after the URL expires, and the object cannot
be uploaded again before then. File locking is not offered: `info/lfs/locks/verify` answers 501, which
makes Git LFS stop checking locks on later pushes.

The desktop negotiates the `beutl-tus` transfer. Its upload action is a
standard tus 1.0 endpoint (core, creation and expiration) that any tus client
can use with the repository access token, for example tus-js-client with a
`chunkSize` from 5 to 32 MiB. Each PATCH stores one B2 multipart part, so
non-final PATCH requests must contain 5–32 MiB, an object has at most 10,000
parts, and the 10,000th part must finish it; the desktop sends 32 MiB parts.
An empty object is complete once it is created. HEAD recovers the accepted
offset after interruption or a lost response. An upload reservation lasts 24
hours; accepted parts extend it, so a large upload on a slow link keeps going.

One tus stream is limited by its single connection; measured from Japan through
the production Worker it moved 5 MiB/s, and four concurrent streams 20 MiB/s.
The endpoint therefore also takes parts out of order, which the desktop sends
four at a time. Responses carry `Beutl-Part-Size: 33554432`. A PATCH may store
any 32 MiB part at or after the accepted offset (the last part may be shorter)
when its `Beutl-Sha256-State` header names the SHA-256 state of the object's
bytes before it, as 64 hex digits of the eight chaining words; every part
already accepted must then be a full 32 MiB part. The part is hashed from that
state as it streams to B2. The accepted offset passes a stored part only when
the state it named equals the state the bytes before it reached, so a claimed
state can never stand in for different earlier bytes; a mismatch discards the
upload. A part being sent again is passed only once that upload settles, and a
receipt that arrives after the offset passed its part is refused, so the stored
digest always belongs to the part B2 assembles. HEAD returns the state at the
accepted offset, so a resumed upload
continues hashing there. Clients that send parts in order need none of this.

For tus, an ordinary Worker streams each part into a B2 multipart upload and
continues the object's SHA-256 over the bytes as they pass. The repository
Durable Object serializes metadata, reservations, offsets, receipts and the hash
state at the accepted offset (eight words and fewer than 64 tail bytes). It
never relays LFS upload or download bodies, and stored bytes are never read
back. The PATCH that stores the last byte compares the digest with the LFS OID
before B2 assembles the parts: a mismatch discards the upload, and a match pins
the B2 version and commits the account reservation. A tus client is therefore
finished when that PATCH returns 204 with `Upload-Verified: true`; if the
response is lost, HEAD completes the publication.

Downloads use **B2 → ordinary Cloudflare Worker → client** streaming. They check
repository ownership and token scope, fetch the recorded version, and support
HEAD, single byte ranges and If-Range. Responses are private/no-store, with no
direct B2 URL redirect. The desktop retains and rehashes interrupted downloads.
This follows Backblaze's documented
[private-bucket Cloudflare route](https://www.backblaze.com/docs/cloud-storage-deliver-private-backblaze-b2-content-through-cloudflare-cdn)
for free B2-to-Cloudflare transfer; storage, B2 API operations and Worker compute
still have their provider charges. Production billing has not been measured.

## Browsing on the web

The dashboard shows a repository's files and first-parent history to its owner
only, at `/dashboard/repositories/{id}` and `/dashboard/repositories/{id}/commits`.
Any branch, tag or commit can be chosen; the ref and path live in the query
string. The repository object reads refs, trees, blobs and commits in its queue,
so a push or a history collection never replaces a pack while it is read.
Directories list folders first; a Git LFS pointer is shown with its media size.

Each bucket request is a round trip from the repository object to B2, so the
views share what they read: the refs, the pack listing and the packs stay in the
object's memory (up to twice the history limit, for five minutes) and later views
read nothing from the bucket. Every other request to the object, such as a push,
a fetch, a media upload or the maintenance alarm, drops that cache before it runs.
Only the repository object writes the stored repository, so a view never shows
a state older than the last write it queued behind.

Files open in the same preview as the storage screen: images, video, audio and
the start of text files. `/api/repositories/{id}/content?ref=&path=` streams a
file to the signed-in owner and answers anyone else, and any missing ref or path,
with the same 404. LFS media streams from its pinned B2 version through the LFS
download path, ordinary blobs from the repository object, and both honor one
byte range so players can seek. The type and disposition come from the file
name with the storage content route's rules: only safe image, video and audio
types render inline, everything else downloads, and responses are private and
sandboxed.

## Storage accounting and cleanup

The existing account storage API/UI meter adds ordinary File bytes, current Git
objects and verified LFS bytes. Pending File uploads and Git/LFS reservations
also count during admission. Each admission writes the same account row inside
the retryable transaction so concurrent File and Git requests cannot both admit
the same remaining capacity.

The same committed bytes are also shown per repository. `GET /api/v3/repos` and
`GET /api/v3/repos/{id}` return `storage: { historyBytes, mediaBytes }`, where
`historyBytes` is the repository's current Git objects and `mediaBytes` the sum
of its verified LFS objects; two queries cover all of an owner's repositories.
Responses to a create, rename or thumbnail change omit `storage`. The
single-repository read also returns `storage.pendingDeletion: { bytes, count,
deleteAfter }` while verified media that no branch or tag references waits for
collection (see below). It comes from the repository object, so the list omits
it to avoid one object request per repository, and a failure to read it only
omits it. The dashboard shows the total on each repository and both amounts and
any pending deletion on the repository page.

Alarms clean expired uploads, abort orphan multipart uploads and prune old B2
versions while preserving every verified record's exact version. Daily sweeps
also catch later versions. Cron recovers stranded reservations and deleted
repositories independently of the feature flag. Deletion retains its reservation
until physical cleanup succeeds and a final multipart abort after a two-hour
grace period covers in-flight parts. Repeated cleanup failures are logged with
repository/OID and failure counts; investigate provider permissions or retention
before manually changing accounting.

The daily alarm also collects LFS objects that no branch or tag points to
anywhere in its history, such as media of a deleted branch or an upload whose
push never happened. An object becomes a candidate seven days after it was last
uploaded or offered to an upload batch, because clients upload media before
pushing the commits that point to it. The repository object walks every commit,
tree, annotated tag and small blob reachable from its refs and treats any blob
of at most 1 KiB with an `oid sha256:` line as a pointer. If any ref or object
cannot be read, nothing is collected and the walk is retried an hour later.
Collection unpublishes the record, deletes every B2 version and releases the
account reservation, at most 100 objects per run. The walk is skipped while no
push has happened and no new object has become a candidate since the last one.

Every walk also records which verified objects it found unreferenced, whether
or not their grace period has ended: their bytes, their count and the earliest
end of a grace period (`lfsPending`, deleted when there are none). That is the
repository's `pendingDeletion`; its `deleteAfter` is that earliest end, and the
object is deleted at the first daily run after it. So that the summary follows a
push, such as one that combined history in Beutl Desktop, the alarm after a push
refreshes it even when collection does not run. It reuses the refs walk of the
history collection described below and walks on its own only when that did not
run or failed; a repository without verified media skips the walk. Between walks
the summary can be stale: an upload batch that offers a pending object again
restarts its grace period without a walk, so `deleteAfter` can be too early
until the next push or collection.

After a push, the next alarm also removes Git objects that no branch or tag
reaches, such as the commits of a deleted branch or of history a force push
replaced. It walks the same history and moves the reachable objects into one new
pack, copying each stored entry so deltas stay compressed. Git pushes thin packs
whose deltas can name objects of older packs, so a kept delta also keeps its
base even when nothing reaches that base any more. Old packs and loose objects
are deleted only after the new pack indexes to exactly the kept objects; the
version sweep then removes their B2 versions and the account's Git bytes are
settled. Collection is skipped when it would not shrink the stored history,
since a rewritten delta names its base in 20 bytes; a pack that an interrupted
push left without an index holds nothing Git can read and is deleted either
way. If any ref or object cannot be read, nothing is deleted and the walk is
retried an hour later.

Validation uses mocked B2/CockroachDB interfaces, resumable SHA-256 vectors,
streaming/range tests and native Git push/clone/pull. Stock Git LFS (basic) and
tus-js-client (resumed tus) uploads have also run locally against the B2
development bucket, including a resumed 5.03 GiB object through the desktop agent. Provider
billing and CockroachDB contention/migration deployment still require an
authorized staging rehearsal.
