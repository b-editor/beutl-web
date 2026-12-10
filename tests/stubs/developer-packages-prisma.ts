// An in-memory stand-in for the Prisma models that the owner API (/api/v3/developer/packages,
// b-editor/beutl-web#394) and the @beutl/db helpers it calls touch. It implements only the queries they make,
// with Prisma's semantics for the parts they rely on: nested `select` with `where` and `orderBy`, compound unique
// keys, insensitive name filters, and a failed `update` when `where` matches nothing. Anything else throws, so a
// new query shows up as a test failure rather than a silent wrong answer.

type Row = Record<string, unknown>;

export type PackageRow = {
  id: string;
  name: string;
  audience: "USER" | "DEVELOPMENT";
  displayName: string | null;
  description: string;
  shortDescription: string;
  published: boolean;
  webSite: string;
  tags: string[];
  iconFileId: string | null;
  userId: string;
  interval: null;
  updatedAt: Date;
};
export type ReleaseRow = {
  id: string;
  packageId: string;
  version: string;
  title: string;
  description: string;
  targetVersion: string;
  fileId: string | null;
  published: boolean;
  artifactLocked: boolean;
  nugetMetadata: unknown;
  nugetVersion: string | null;
  downloads: bigint;
};
export type ScreenshotRow = { packageId: string; fileId: string; order: number };
export type PackageTranslationRow = {
  packageId: string;
  lang: string;
  displayName: string | null;
  shortDescription: string | null;
  description: string | null;
};
export type ReleaseTranslationRow = { releaseId: string; lang: string; description: string | null };
export type FileRow = {
  id: string;
  userId: string;
  name: string;
  mimeType: string;
  objectKey: string;
  size: bigint;
};
export type PublishedVersionRow = { name: string; version: string; releaseId: string };
export type AuditRow = {
  userId: string | null;
  action: string;
  details: string | null | undefined;
  ipAddress: string | null | undefined;
  userAgent: string | null | undefined;
  port: string | null | undefined;
};

export type DeveloperPackagesState = {
  packages: PackageRow[];
  releases: ReleaseRow[];
  screenshots: ScreenshotRow[];
  packageTranslations: PackageTranslationRow[];
  releaseTranslations: ReleaseTranslationRow[];
  files: FileRow[];
  publishedVersions: PublishedVersionRow[];
  audits: AuditRow[];
};

type Model =
  | "package"
  | "packageScreenshot"
  | "release"
  | "packageTranslation"
  | "releaseTranslation"
  | "file"
  | "publishedPackageVersion"
  | "user"
  | "packagePricing";
type Relation = {
  model: Model;
  many: boolean;
  rows: (state: DeveloperPackagesState, row: Row) => Row[];
};

const RELATIONS: Record<Model, Record<string, Relation>> = {
  package: {
    PackageTranslation: {
      model: "packageTranslation",
      many: true,
      rows: (s, row) => s.packageTranslations.filter((item) => item.packageId === row.id),
    },
    PackageScreenshot: {
      model: "packageScreenshot",
      many: true,
      rows: (s, row) => s.screenshots.filter((item) => item.packageId === row.id),
    },
    Release: {
      model: "release",
      many: true,
      rows: (s, row) => s.releases.filter((item) => item.packageId === row.id),
    },
    iconFile: {
      model: "file",
      many: false,
      rows: (s, row) => s.files.filter((item) => item.id === row.iconFileId),
    },
    user: {
      model: "user",
      many: false,
      rows: (_s, row) => [{ id: row.userId, Profile: null }],
    },
    packagePricing: { model: "packagePricing", many: true, rows: () => [] },
  },
  packageScreenshot: {
    file: {
      model: "file",
      many: false,
      rows: (s, row) => s.files.filter((item) => item.id === row.fileId),
    },
    package: {
      model: "package",
      many: false,
      rows: (s, row) => s.packages.filter((item) => item.id === row.packageId),
    },
  },
  release: {
    ReleaseTranslation: {
      model: "releaseTranslation",
      many: true,
      rows: (s, row) => s.releaseTranslations.filter((item) => item.releaseId === row.id),
    },
    file: {
      model: "file",
      many: false,
      rows: (s, row) => s.files.filter((item) => item.id === row.fileId),
    },
    package: {
      model: "package",
      many: false,
      rows: (s, row) => s.packages.filter((item) => item.id === row.packageId),
    },
  },
  packageTranslation: {},
  releaseTranslation: {},
  file: {},
  publishedPackageVersion: {},
  user: {},
  packagePricing: {},
};

const COMPOUND_KEYS = new Set([
  "packageId_lang",
  "packageId_fileId",
  "releaseId_lang",
  "name_version",
]);

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (condition === undefined) return true;
    if (COMPOUND_KEYS.has(key)) return matches(row, condition as Row);
    if (typeof condition === "object" && condition !== null && "equals" in condition) {
      const filter = condition as { equals: string; mode?: string };
      // packageNameFilter escapes ILIKE's wildcards; the comparison here is literal.
      const expected = filter.equals.replace(/\\([\\%_])/gu, "$1");
      return filter.mode === "insensitive"
        ? String(row[key]).toLowerCase() === expected.toLowerCase()
        : row[key] === expected;
    }
    if (typeof condition === "object" && condition !== null) {
      throw new Error(`The test Prisma does not filter ${key} by ${JSON.stringify(condition)}`);
    }
    return row[key] === condition;
  });
}

function sorted<T extends Row>(rows: T[], orderBy?: Record<string, "asc" | "desc">): T[] {
  if (!orderBy) return [...rows];
  const [[key, direction]] = Object.entries(orderBy);
  const sign = direction === "desc" ? -1 : 1;
  return rows.toSorted((a, b) => {
    const left = a[key] as string | number;
    const right = b[key] as string | number;
    return left === right ? 0 : left < right ? -sign : sign;
  });
}

type Select = Record<
  string,
  boolean | { select?: Select; where?: Row; orderBy?: Record<string, "asc" | "desc"> }
>;

function project(state: DeveloperPackagesState, model: Model, row: Row, select?: Select): Row {
  if (!select) return { ...row };
  const relations: Record<string, Relation> = RELATIONS[model];
  const out: Row = {};
  for (const [key, value] of Object.entries(select)) {
    if (!value) continue;
    const relation = relations[key];
    if (!relation) {
      out[key] = row[key];
      continue;
    }
    const nested = value === true ? {} : value;
    const related = sorted(
      relation.rows(state, row).filter((item) => matches(item, nested.where)),
      nested.orderBy,
    ).map((item) => project(state, relation.model, item, nested.select));
    out[key] = relation.many ? related : (related[0] ?? null);
  }
  return out;
}

function recordNotFound(): Error {
  return Object.assign(new Error("No record was found for an update."), { code: "P2025" });
}

function assign(row: Row, data: Row) {
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) row[key] = value;
  }
}

export function createDeveloperPackagesPrisma() {
  const state: DeveloperPackagesState = {
    packages: [],
    releases: [],
    screenshots: [],
    packageTranslations: [],
    releaseTranslations: [],
    files: [],
    publishedVersions: [],
    audits: [],
  };
  let sequence = 0;
  const nextId = (prefix: string) => `${prefix}-${++sequence}`;

  type Args = {
    where?: Row;
    select?: Select;
    data?: Row;
    create?: Row;
    update?: Row;
    orderBy?: Record<string, "asc" | "desc">;
  };

  function table<T extends Row>(model: Model, rows: () => T[]) {
    const find = (args: Args) => rows().filter((row) => matches(row, args.where));
    const first = (args: Args) => sorted(find(args), args.orderBy)[0];
    return {
      findFirst: async (args: Args = {}) => {
        const row = first(args);
        return row ? project(state, model, row, args.select) : null;
      },
      findUnique: async (args: Args) => {
        const row = first(args);
        return row ? project(state, model, row, args.select) : null;
      },
      findUniqueOrThrow: async (args: Args) => {
        const row = first(args);
        if (!row) throw recordNotFound();
        return project(state, model, row, args.select);
      },
      findMany: async (args: Args = {}) =>
        sorted(find(args), args.orderBy).map((row) => project(state, model, row, args.select)),
      count: async (args: Args = {}) => find(args).length,
      update: async (args: Args) => {
        const row = first(args);
        if (!row) throw recordNotFound();
        assign(row, args.data ?? {});
        return project(state, model, row, args.select);
      },
      deleteMany: async (args: Args = {}) => {
        const doomed = new Set(find(args));
        const kept = rows().filter((row) => !doomed.has(row));
        rows().splice(0, rows().length, ...kept);
        return { count: doomed.size };
      },
      upsert: async (args: Args) => {
        const row = first(args);
        if (row) {
          assign(row, args.update ?? {});
          return project(state, model, row, args.select);
        }
        const created = { ...(args.create ?? {}) } as T;
        rows().push(created);
        return project(state, model, created, args.select);
      },
    };
  }

  const prisma = {
    package: {
      ...table("package", () => state.packages),
      create: async ({ data }: { data: Partial<PackageRow> }) => {
        const row = {
          id: nextId("package"),
          displayName: null,
          tags: [],
          iconFileId: null,
          interval: null,
          updatedAt: new Date(),
        } as unknown as PackageRow;
        assign(row, data);
        state.packages.push(row);
        return { ...row };
      },
    },
    release: table("release", () => state.releases),
    packageScreenshot: table("packageScreenshot", () => state.screenshots),
    packageTranslation: table("packageTranslation", () => state.packageTranslations),
    releaseTranslation: table("releaseTranslation", () => state.releaseTranslations),
    file: table("file", () => state.files),
    publishedPackageVersion: table("publishedPackageVersion", () => state.publishedVersions),
    auditLog: {
      create: async ({ data }: { data: AuditRow }) => {
        state.audits.push({ ...data });
        return { id: nextId("audit"), ...data };
      },
    },
    // A failed transaction leaves nothing behind, as in the database.
    $transaction: async <T>(work: (tx: unknown) => Promise<T>) => {
      const snapshot = structuredClone(state);
      try {
        return await work(prisma);
      } catch (error) {
        for (const key of Object.keys(state) as (keyof DeveloperPackagesState)[]) {
          const rows = state[key] as unknown[];
          rows.splice(0, rows.length, ...(snapshot[key] as unknown[]));
        }
        throw error;
      }
    },
  };

  return { prisma, state, nextId };
}
