// @vitest-environment happy-dom
import { mkdirSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, createElement } from "../../apps/web/node_modules/react";
import { createRoot, type Root } from "../../apps/web/node_modules/react-dom/client";
import { setDbProvider } from "@beutl/db";

const mocks = vi.hoisted(() => ({
  signedIn: true,
  revalidate: vi.fn(),
  audit: vi.fn(),
  confirm: vi.fn(async () => true),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@beutl/next/language", () => ({ getLanguage: async () => "ja" }));
vi.mock("@beutl/next/audit-log", async () => ({
  addAuditLog: mocks.audit,
  auditLogActions: (await import("@beutl/db")).auditLogActions,
}));
vi.mock("@/lib/auth-guard", () => ({
  authenticated: async (run: (session: unknown) => unknown) =>
    mocks.signedIn
      ? run({ user: { id: "owner" }, session: { id: "session" } })
      : { success: false, message: "Unauthenticated" },
}));
vi.mock("@/lib/passkey-confirmation", () => ({ confirmWithPasskey: mocks.confirm }));

import { getTranslation } from "@beutl/i18n";
import {
  addTrustedPublisher,
  removeTrustedPublisher,
  retrieveTrustedPublishers,
} from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/developer/api-keys/trusted-publisher-actions";
import { TrustedPublishers } from "../../apps/web/src/app/[lang]/(dashboard)/dashboard/developer/api-keys/trusted-publishers";

const DAY = 86400000;
const id = "77777777-7777-4777-8777-777777777777";
const row = {
  id,
  repositoryOwner: "b-editor",
  repository: "sample",
  workflow: "release.yml",
  environment: null as string | null,
  packageIds: [] as string[],
  repositoryOwnerId: "2" as string | null,
  repositoryId: "1" as string | null,
  createdAt: new Date(),
  lastUsedAt: null as Date | null,
};
let rows: (typeof row)[];
let signedInAt: Date;
const db = {
  $transaction: async (work: (tx: unknown) => unknown) => work(db),
  passkey: { count: async () => 0 },
  session: {
    findFirst: async () => ({ id: "session", createdAt: signedInAt }),
    findUnique: async () => ({ id: "session", createdAt: signedInAt, passkeyVerifiedAt: null }),
  },
  nugetTrustedPublisher: {
    findMany: vi.fn(async () => rows),
    create: vi.fn(async ({ data }) => ({ ...row, repositoryId: null, ...data })),
    deleteMany: vi.fn(async ({ where }) => ({
      count: where.id === id && where.userId === "owner" ? 1 : 0,
    })),
  },
};
const input = {
  repository: "b-editor/Sample",
  workflow: "release.yml",
  environment: "",
  packageIds: "",
};
const repository = (body: object, status = 200) =>
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(body, { status }));
const t = async (key: string) => (await getTranslation("ja")).t(key);
const failure = async (key: string) => ({ success: false, message: await t(key) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.signedIn = true;
  rows = [];
  signedInAt = new Date();
  setDbProvider(async () => db as never);
  vi.stubGlobal("fetch", vi.fn());
  vi.stubEnv("GITHUB_PAT", "server-token");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("trusted publisher actions", () => {
  it("pins a public repository to its numeric IDs when it is added", async () => {
    repository({ id: 11, private: false, owner: { id: 22 } });
    expect(
      await addTrustedPublisher({ ...input, packageIds: "Sample.Library, Sample.Extension" }),
    ).toEqual({
      success: true,
      data: {
        id,
        repository: "b-editor/Sample",
        workflow: "release.yml",
        environment: null,
        packageIds: ["Sample.Library", "Sample.Extension"],
        confirmation: null,
        lastUsedAt: null,
      },
    });
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://api.github.com/repos/b-editor/Sample");
    expect(db.nugetTrustedPublisher.create.mock.calls[0][0].data).toEqual({
      userId: "owner",
      repositoryOwner: "b-editor",
      repository: "Sample",
      workflow: "release.yml",
      environment: null,
      packageIds: ["Sample.Library", "Sample.Extension"],
      repositoryId: "11",
      repositoryOwnerId: "22",
    });
    expect(mocks.audit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        userId: "owner",
        action: "account.trustedPublisherCreated",
        details: `id: ${id}, repository: b-editor/Sample, workflow: release.yml, environment: , packages: Sample.Library Sample.Extension`,
        prisma: db,
      }),
    );
    expect(mocks.revalidate).toHaveBeenCalledWith("/ja/dashboard/developer/api-keys");
  });

  it.each<[string, () => unknown]>([
    // The server's token may see it. Its user must not learn that it exists.
    ["private", () => repository({ id: 11, private: true, owner: { id: 22 } })],
    ["missing", () => repository({}, 404)],
    ["renamed", () => repository({}, 301)],
    ["not answered", () => vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"))],
  ])("waits for the first publication of a repository that is %s", async (_, answer) => {
    answer();
    const result = await addTrustedPublisher(input);
    expect(result).toMatchObject({
      success: true,
      data: { confirmation: { expired: false, deadline: expect.any(String) } },
    });
    expect(db.nugetTrustedPublisher.create.mock.calls[0][0].data).not.toHaveProperty(
      "repositoryId",
    );
  });

  it("refuses invalid, repeated and excessive workflows, and a session that is not recent", async () => {
    expect(await addTrustedPublisher({ ...input, repository: "sample" })).toEqual(
      await failure("developer:trustedPublishing.errors.invalidSettings"),
    );
    expect(await addTrustedPublisher({ ...input, packageIds: "Sample.*" })).toEqual(
      await failure("developer:trustedPublishing.errors.invalidSettings"),
    );
    expect(await addTrustedPublisher(undefined as never)).toEqual(
      await failure("developer:trustedPublishing.errors.invalidSettings"),
    );
    rows = [row];
    repository({}, 404);
    expect(await addTrustedPublisher(input)).toEqual(
      await failure("developer:trustedPublishing.errors.alreadyExists"),
    );
    rows = Array.from({ length: 50 }, (_, i) => ({ ...row, repository: `sample-${i}` }));
    repository({}, 404);
    expect(await addTrustedPublisher(input)).toEqual(
      await failure("developer:trustedPublishing.errors.limitReached"),
    );
    signedInAt = new Date(Date.now() - 2 * DAY);
    expect(await addTrustedPublisher(input)).toEqual(await failure("account:security.signInAgain"));
    mocks.signedIn = false;
    expect(await addTrustedPublisher(input)).toEqual(
      await failure("account:apiKeys.errors.unauthorized"),
    );
    expect(db.nugetTrustedPublisher.create).not.toHaveBeenCalled();
  });

  it("lists and deletes only the owner's workflows", async () => {
    rows = [
      row,
      { ...row, repositoryId: null, createdAt: new Date(Date.now() - 8 * DAY) },
      { ...row, repositoryId: null },
    ];
    const listed = await retrieveTrustedPublishers();
    expect(listed.success && listed.data?.map(({ confirmation }) => confirmation?.expired)).toEqual(
      [undefined, true, false],
    );
    expect(db.nugetTrustedPublisher.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "owner" } }),
    );
    expect((await removeTrustedPublisher(id)).success).toBe(true);
    expect(mocks.audit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ action: "account.trustedPublisherDeleted" }),
    );
    for (const missing of ["99999999-9999-4999-8999-999999999999", "not-an-id"])
      expect(await removeTrustedPublisher(missing)).toEqual(
        await failure("developer:trustedPublishing.errors.notFound"),
      );
  });
});

describe("trusted publishers in the developer console", () => {
  let root: Root, container: HTMLDivElement;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
  });
  /** With a directory in BEUTL_TRUSTED_PUBLISHERS_PREVIEW, writes the markup for a look in a browser. */
  const preview = (name: string) => {
    const directory = process.env.BEUTL_TRUSTED_PUBLISHERS_PREVIEW;
    if (!directory) return;
    mkdirSync(directory, { recursive: true });
    writeFileSync(`${directory}/${name}.html`, document.body.innerHTML);
  };
  const render = async (lang: string) => {
    const result = await retrieveTrustedPublishers();
    await act(() =>
      root.render(
        createElement(TrustedPublishers, {
          lang,
          initialResult: result,
          passkeyUserId: "owner",
          userName: "yuto",
          nugetOrigin: "https://nuget.example",
        }),
      ),
    );
  };

  it.each(["ja", "en", "de"])("adds a workflow and shows what to put in it (%s)", async (lang) => {
    rows = [
      { ...row, lastUsedAt: new Date("2026-12-27T00:00:00Z") },
      {
        ...row,
        id: "pending",
        repository: "private-tools",
        repositoryId: null,
        packageIds: ["BEditor.PrivateTools", "BEditor.PrivateTools.Abstractions"],
      },
      {
        ...row,
        id: "expired",
        repository: "forgotten",
        environment: "production",
        repositoryId: null,
        createdAt: new Date(Date.now() - 8 * DAY),
      },
    ];
    await render(lang);
    const items = [...container.querySelectorAll("li")].map((item) => item.textContent);
    expect(items).toHaveLength(3);
    expect(items[2]).toContain("production");
    expect(items[1]).toContain("BEditor.PrivateTools, BEditor.PrivateTools.Abstractions");
    preview(`list-${lang}`);

    await act(() => container.querySelector<HTMLButtonElement>("section button")!.click());
    preview(`add-${lang}`);
    const type = (name: string, value: string) =>
      act(() => {
        const field = document.querySelector<HTMLInputElement>(`#trusted-publisher-${name}`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          field,
          value,
        );
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await type("repository", "b-editor/added");
    await type("workflow", "publish.yml");
    await type("environment", "release");
    await type("packageIds", "BEditor.Added");
    repository({ id: 11, private: false, owner: { id: 22 } });
    await act(async () => {
      document
        .querySelector("#add-trusted-publisher")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith("owner");
    expect(container.querySelectorAll("li")).toHaveLength(4);
    expect(container.querySelector("li")!.textContent).toContain("BEditor.Added");
    const example = document.querySelector("pre")!.textContent!;
    for (const line of [
      '    environment: "release"',
      "      id-token: write",
      '          user: "yuto"',
      "          token-service-url: https://nuget.example/api/v2/token",
      "          audience: https://nuget.example",
      "--source https://nuget.example/v3/index.json",
    ])
      expect(example).toContain(line);
    preview(`example-${lang}`);
  });
});
