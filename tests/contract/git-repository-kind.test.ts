import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { sign } from "hono/jwt";
import { runWithDbProvider, type PrismaClient } from "@beutl/db";
import { api } from "@beutl/api/app";
import type { GitEnvironment } from "@beutl/api/git/environment";

const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const otherId = "22222222-2222-4222-8222-222222222222";
const createdAt = new Date("2026-10-04T00:00:00Z");

type RepositoryRow = {
  id: string;
  ownerId: string | null;
  name: string;
  kind: string;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  thumbnailUpdatedAt: Date | null;
  historyBytes: bigint;
};

function row(overrides: Partial<RepositoryRow> = {}): RepositoryRow {
  return {
    id,
    ownerId: "owner",
    name: "Project",
    kind: "project",
    deletedAt: null,
    createdAt,
    updatedAt: createdAt,
    thumbnailUpdatedAt: null,
    historyBytes: 0n,
    ...overrides,
  };
}

let rows: RepositoryRow[] = [];
const create = vi.fn();
const findUnique = vi.fn();
const findMany = vi.fn();
const findFirst = vi.fn();
const count = vi.fn();
const update = vi.fn();
const updateUser = vi.fn();
const groupBy = vi.fn();
let db: PrismaClient;

const env: GitEnvironment = {
  BEUTL_GIT_ENABLED: "true",
  BEUTL_S3_ENDPOINT: "https://s3.example",
  BEUTL_S3_REGION: "test",
  BEUTL_S3_BUCKET: "test",
  BEUTL_S3_ACCESS_KEY_ID: "test",
  BEUTL_S3_SECRET_ACCESS_KEY: "test",
  BEUTL_GIT_REPOSITORIES: {
    idFromName: (name) => name,
    get: () => ({ fetch: async () => Response.json({}) }),
  },
};

async function request(
  method: string,
  path: string,
  body: unknown,
  owner = "owner",
): Promise<Response> {
  const token = await sign(
    {
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": owner,
      exp: Math.floor(Date.now() / 1000) + 60,
    },
    process.env.JWT_SECRET!,
    "HS256",
  );
  return runWithDbProvider(
    async () => db,
    async () =>
      api.fetch(
        new Request(`https://git.example${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        env,
      ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", "api-test-secret");
  vi.stubEnv("JWT_ISSUER", "");
  vi.stubEnv("JWT_AUDIENCE", "");
  rows = [];
  create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    const created = row({
      id: (data.id as string | undefined) ?? "33333333-3333-4333-8333-333333333333",
      ownerId: data.ownerId as string,
      name: data.name as string,
      kind: data.kind as string,
    });
    rows.push(created);
    return created;
  });
  findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    rows.find((candidate) => candidate.id === where.id),
  );
  findMany.mockImplementation(
    async ({ where }: { where: { ownerId?: string; deletedAt?: null; id?: { in: string[] } } }) =>
      rows.filter(
        (candidate) =>
          (where.ownerId === undefined || candidate.ownerId === where.ownerId) &&
          (where.deletedAt === undefined || candidate.deletedAt === where.deletedAt) &&
          (where.id?.in === undefined || where.id.in.includes(candidate.id)),
      ),
  );
  findFirst.mockImplementation(
    async ({ where }: { where: { id: string; ownerId: string; deletedAt: null } }) =>
      rows.find(
        (candidate) =>
          candidate.id === where.id &&
          candidate.ownerId === where.ownerId &&
          candidate.deletedAt === where.deletedAt,
      ) ?? null,
  );
  count.mockImplementation(
    async ({ where }: { where: { ownerId: string; deletedAt: null } }) =>
      rows.filter(
        (candidate) =>
          candidate.ownerId === where.ownerId && candidate.deletedAt === where.deletedAt,
      ).length,
  );
  update.mockImplementation(
    async ({
      where,
      data,
    }: {
      where: { id: string; ownerId: string; deletedAt: null };
      data: Partial<RepositoryRow>;
    }) => {
      const index = rows.findIndex(
        (candidate) =>
          candidate.id === where.id &&
          candidate.ownerId === where.ownerId &&
          candidate.deletedAt === where.deletedAt,
      );
      if (index < 0) throw { code: "P2025" };
      const updated = { ...rows[index], ...data };
      rows[index] = updated;
      return updated;
    },
  );
  updateUser.mockResolvedValue({ id: "owner" });
  groupBy.mockResolvedValue([]);
  db = {
    $transaction: async (work: (tx: unknown) => unknown) => work(db),
    user: { update: updateUser },
    gitLfsStorage: { groupBy },
    gitRepository: { create, findUnique, findMany, findFirst, count, update },
  } as unknown as PrismaClient;
});
afterEach(() => vi.unstubAllEnvs());

describe("repository kind", () => {
  it("creates a media repository with kind media", async () => {
    const response = await request("POST", "/api/v3/repos", {
      name: "Shared media",
      kind: "media",
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ name: "Shared media", kind: "media" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({
      data: { ownerId: "owner", name: "Shared media", kind: "media" },
    });
  });

  it("defaults a repository without a kind to project", async () => {
    const response = await request("POST", "/api/v3/repos", { name: "Project" });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ name: "Project", kind: "project" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({
      data: { ownerId: "owner", name: "Project", kind: "project" },
    });
  });

  it.each(["folder", null, 1])(
    "rejects an invalid repository kind %j before creating anything",
    async (kind) => {
      const response = await request("POST", "/api/v3/repos", { name: "Project", kind });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ message: "Invalid repository kind" });
      expect(create).not.toHaveBeenCalled();
    },
  );

  it("returns the existing repository for a retried kind and conflicts when the kind differs", async () => {
    rows = [row({ id, name: "Shared media", kind: "media" })];

    const retried = await request("POST", "/api/v3/repos", {
      name: "Shared media",
      creationId: id,
      kind: "media",
    });
    expect(retried.status).toBe(201);
    expect(await retried.json()).toMatchObject({
      id,
      name: "Shared media",
      kind: "media",
    });
    expect(create).not.toHaveBeenCalled();

    const conflict = await request("POST", "/api/v3/repos", {
      name: "Shared media",
      creationId: id,
      kind: "project",
    });
    expect(conflict.status).toBe(409);
    expect(create).not.toHaveBeenCalled();
    expect(rows[0].kind).toBe("media");
  });

  it("returns each row's kind from the list and single-repository reads", async () => {
    rows = [
      row({ id, name: "Shared media", kind: "media" }),
      row({ id: otherId, name: "Project", kind: "project" }),
    ];

    const list = await request("GET", "/api/v3/repos", undefined);
    expect(list.status).toBe(200);
    const { repositories } = (await list.json()) as {
      repositories: Array<{ id: string; kind: string }>;
    };
    expect(repositories.map(({ id: repositoryId, kind }) => ({ id: repositoryId, kind }))).toEqual([
      { id, kind: "media" },
      { id: otherId, kind: "project" },
    ]);

    const media = await request("GET", `/api/v3/repos/${id}`, undefined);
    expect(media.status).toBe(200);
    expect(await media.json()).toMatchObject({ id, kind: "media" });

    const project = await request("GET", `/api/v3/repos/${otherId}`, undefined);
    expect(project.status).toBe(200);
    expect(await project.json()).toMatchObject({ id: otherId, kind: "project" });
  });

  it("updates only the kind when patching kind", async () => {
    rows = [row({ kind: "project" })];
    const response = await request("PATCH", `/api/v3/repos/${id}`, { kind: "media" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id, kind: "media" });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toEqual({
      where: { id, ownerId: "owner", deletedAt: null },
      data: { kind: "media" },
    });
    expect(update.mock.calls[0][0].data).not.toHaveProperty("name");
  });

  it("updates only the name when patching name", async () => {
    rows = [row({ kind: "media" })];
    const response = await request("PATCH", `/api/v3/repos/${id}`, { name: "Renamed" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id, name: "Renamed", kind: "media" });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toEqual({
      where: { id, ownerId: "owner", deletedAt: null },
      data: { name: "Renamed" },
    });
    expect(update.mock.calls[0][0].data).not.toHaveProperty("kind");
  });

  it("updates both name and kind when patching both", async () => {
    rows = [row({ kind: "project" })];
    const response = await request("PATCH", `/api/v3/repos/${id}`, {
      name: "  Renamed  ",
      kind: "media",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id,
      name: "Renamed",
      kind: "media",
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toEqual({
      where: { id, ownerId: "owner", deletedAt: null },
      data: { name: "Renamed", kind: "media" },
    });
  });

  it.each([
    [{}, "Invalid repository name"],
    [{ kind: "folder" }, "Invalid repository kind"],
  ])("rejects invalid patch input %j", async (body, expectedMessage) => {
    rows = [row()];
    const response = await request("PATCH", `/api/v3/repos/${id}`, body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: expectedMessage });
    expect(update).not.toHaveBeenCalled();
  });

  it("does not update another owner's repository", async () => {
    rows = [row()];
    const response = await request(
      "PATCH",
      `/api/v3/repos/${id}`,
      { kind: "media" },
      "other-owner",
    );
    expect(response.status).toBe(404);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toEqual({
      where: { id, ownerId: "other-owner", deletedAt: null },
      data: { kind: "media" },
    });
    expect(rows[0].kind).toBe("project");
  });
});
