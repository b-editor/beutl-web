export const GIT_REPOSITORY_LIMIT = 20;
export const GIT_REPOSITORY_NAME_MAX_LENGTH = 80;
export const MAX_GIT_REPOSITORY_THUMBNAIL_BYTES = 1024 * 1024;
export const MAX_GIT_REPOSITORY_THUMBNAIL_DIMENSION = 1024;

export function isValidGitRepositoryName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= GIT_REPOSITORY_NAME_MAX_LENGTH &&
    !/[\p{Cc}/\\]/u.test(value)
  );
}

export function isGitRepositoryId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(value) &&
    value !== "00000000-0000-0000-0000-000000000000"
  );
}

export const GIT_REPOSITORY_KINDS = ["project", "media"] as const;
export type GitRepositoryKind = (typeof GIT_REPOSITORY_KINDS)[number];

export function isGitRepositoryKind(value: unknown): value is GitRepositoryKind {
  return value === "project" || value === "media";
}

export type GitRepositorySummary = {
  id: string;
  name: string;
  /** What the repository holds: a Beutl project or a shared media folder. */
  kind: GitRepositoryKind;
  url: string;
  createdAt: string;
  updatedAt: string;
  thumbnailUpdatedAt: string | null;
  /** Set by the list and single-repository reads; responses to changes omit it. */
  storage?: GitRepositoryStorage;
};

/** Bytes a repository holds on the account, as the storage meter counts them. */
export type GitRepositoryStorage = {
  /** Current Git objects. */
  historyBytes: number;
  /** Verified Git LFS objects, including those waiting to be deleted. */
  mediaBytes: number;
  /**
   * Media no branch or tag references any more, deleted automatically at the
   * first daily collection after `deleteAfter`. Only the single-repository read
   * returns it, and only while there is any.
   */
  pendingDeletion?: { bytes: number; count: number; deleteAfter: string };
};

export const GIT_ACCESS_TOKEN_LIMIT = 50;
export const GIT_ACCESS_TOKEN_NAME_MAX_LENGTH = 80;
export type GitAccessTokenScope = "read" | "write";

export function isValidGitAccessTokenName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= GIT_ACCESS_TOKEN_NAME_MAX_LENGTH &&
    !/\p{Cc}/u.test(value)
  );
}

/** A token as the dashboard and API list it; the secret itself is shown only once. */
export type GitAccessTokenSummary = {
  id: string;
  name: string;
  scope: GitAccessTokenScope;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
};

export type CreatedGitAccessToken = GitAccessTokenSummary & { token: string };

/** The branches and tags of a repository, and the branch its HEAD names. */
export type GitRef = { name: string; oid: string };
export type GitRefList = { defaultBranch: string | null; branches: GitRef[]; tags: GitRef[] };

/** One entry of a directory in a commit's tree. */
export type GitTreeEntry = {
  name: string;
  path: string;
  type: "tree" | "blob" | "submodule";
  oid: string;
  /** Bytes of a blob as Git stores it; a Git LFS pointer's media size is in `lfs`. */
  size?: number;
  /** Set when the blob is a Git LFS pointer. */
  lfs?: { oid: string; size: number };
};

/** What a path names in a commit: a directory and its entries, or one file. */
export type GitPathView =
  | { kind: "tree"; commit: string; path: string; entries: GitTreeEntry[] }
  | { kind: "blob"; commit: string; path: string; entry: GitTreeEntry };

export type GitCommitSummary = {
  oid: string;
  message: string;
  authorName: string;
  authorEmail: string;
  authoredAt: string;
  parents: string[];
};

/** A page of first-parent history; `next` continues it. */
export type GitCommitPage = { commits: GitCommitSummary[]; next: string | null };

/** A branch, a tag or a full commit ID, as the dashboard names a version. */
export function isGitRevision(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 255 &&
    !/[\p{Cc}\s~^:?*[\\]|\.\.|^\/|\/$|\.lock$|@\{/u.test(value)
  );
}

/** A path inside a repository: no empty, `.` or `..` segments. */
export function isGitTreePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 4096 &&
    !/\p{Cc}/u.test(value) &&
    (value === "" ||
      value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".."))
  );
}
