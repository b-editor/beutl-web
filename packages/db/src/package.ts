import { getDb } from "./provider";
import { normalizeNugetId, PACKAGE_SCREENSHOT_MAX_COUNT } from "@beutl/core";
import { profileUserNameFilter } from "./profile";
import { packageTranslationSelect } from "./localization";
import type { PaymentInterval } from "@prisma/client";
import type { PrismaTransaction } from "./transaction";
import { startRetryableTransaction } from "./transaction";
import { preparePackageDeletionOutboxes } from "./package-checkout-attempt";
import {
  deleteUnreferencedFilesWithStorageCleanup,
  deleteUnreferencedFileWithStorageCleanup,
} from "./file";

/** Prisma's insensitive equality uses ILIKE; package IDs must match underscores literally. */
export function packageNameFilter(name: string) {
  return { equals: name.replace(/[\\%_]/gu, "\\$&"), mode: "insensitive" as const };
}

export class PackageIdentityReservedError extends Error {
  constructor() {
    super("This package ID was previously published and is permanently reserved.");
  }
}

export class PackageScreenshotLimitError extends Error {
  constructor() {
    super(`A package may have at most ${PACKAGE_SCREENSHOT_MAX_COUNT} screenshots.`);
  }
}

export class PackageScreenshotAudienceError extends Error {
  constructor() {
    super("Only a USER package may have screenshots.");
  }
}

export async function assertPackageIdNotReserved(db: PrismaTransaction, name: string) {
  if (
    await db.publishedPackageVersion.findFirst({
      where: { name: normalizeNugetId(name) },
      select: { name: true },
    })
  ) {
    throw new PackageIdentityReservedError();
  }
}

export async function findPackageBasicByName({
  name,
  prisma,
}: {
  name: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return db.package.findFirst({
    where: {
      audience: "USER",
      name: name,
    },
    select: {
      id: true,
      userId: true,
      published: true,
    },
  });
}

/** The package with this ID, whoever owns it, so that a caller can tell a missing package from another user's. */
export async function findPackageOwnerByName({
  name,
  prisma,
}: {
  name: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return db.package.findFirst({
    where: { name: packageNameFilter(name) },
    select: { id: true, name: true, userId: true, audience: true },
  });
}

export async function getPackagePublishedByIdOrThrow({
  id,
  prisma,
}: {
  id: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return db.package.findFirstOrThrow({
    where: {
      id,
    },
    select: {
      published: true,
    },
  });
}

export async function findPackagesForLibraryResponse({
  ids,
  currency,
  lang,
  prisma,
}: {
  ids: string[];
  currency: string | null;
  lang?: string;
  prisma?: PrismaTransaction;
}) {
  if (ids.length === 0) return [];
  const db = prisma ?? (await getDb());
  return await db.package.findMany({
    where: {
      audience: "USER",
      id: { in: ids },
    },
    select: {
      published: true,
      id: true,
      name: true,
      displayName: true,
      shortDescription: true,
      tags: true,
      iconFileId: true,
      userId: true,
      ...(lang ? packageTranslationSelect(lang) : {}),
      user: {
        select: {
          Profile: {
            select: {
              userName: true,
              displayName: true,
              bio: true,
              iconFileId: true,
            },
          },
        },
      },
      packagePricing: {
        where: currency
          ? {
              OR: [
                {
                  currency: {
                    equals: currency,
                    mode: "insensitive",
                  },
                },
                {
                  fallback: true,
                },
              ],
            }
          : {
              fallback: true,
            },
        select: {
          price: true,
          currency: true,
          fallback: true,
        },
      },
      // ライブラリが配るのは公開中のリリースだけ。非公開にした (管理者による
      // 取り下げを含む) 版を「最新」として返すと、取得済みの利用者に配り続けてしまう。
      Release: {
        where: {
          published: true,
        },
        select: {
          id: true,
          version: true,
        },
      },
    },
  });
}

export async function existsPaidPricingForPackage({
  packageId,
  prisma,
}: {
  packageId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return await db.packagePricing.findFirst({
    where: {
      packageId: packageId,
      price: {
        gt: 0,
      },
    },
    select: {
      id: true,
    },
  });
}

export async function retrieveDevPackagesByUserId({
  userId,
  prisma,
}: {
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.package.findMany({
    where: {
      userId: userId,
    },
    select: {
      id: true,
      audience: true,
      name: true,
      displayName: true,
      published: true,
      iconFile: {
        select: {
          id: true,
        },
      },
      Release: {
        select: {
          version: true,
          downloads: true,
        },
      },
    },
  });
}

export async function findPublishedPackageForLibrary({
  id,
  prisma,
}: {
  id: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.package.findFirst({
    where: {
      audience: "USER",
      id,
      published: true,
    },
    select: {
      id: true,
      name: true,
      packagePricing: true,
    },
  });
}

type BillingHistoryPackage = {
  id: string;
  name: string;
  displayName: string | null;
  user: {
    Profile: { displayName: string | null; userName: string } | null;
  };
};

// Takes every package id on a billing history page at once. A per-row lookup
// turns the history into one query per purchase.
export async function findPackagesForBillingHistory({
  packageIds,
  prisma,
}: {
  packageIds: string[];
  prisma?: PrismaTransaction;
}): Promise<Map<string, BillingHistoryPackage>> {
  const uniqueIds = [...new Set(packageIds)];
  if (uniqueIds.length === 0) {
    return new Map();
  }
  const db = prisma || (await getDb());
  const packages = await db.package.findMany({
    where: {
      id: { in: uniqueIds },
    },
    select: {
      id: true,
      name: true,
      displayName: true,
      user: {
        select: {
          Profile: {
            select: {
              displayName: true,
              userName: true,
            },
          },
        },
      },
    },
  });
  return new Map(packages.map((item) => [item.id, item]));
}

export async function retrievePublishedPackagesByUserName({
  userName,
  currency,
  lang,
  prisma,
}: {
  userName: string;
  currency: string | null;
  lang?: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.package.findMany({
    where: {
      audience: "USER",
      user: {
        Profile: {
          userName: profileUserNameFilter(userName),
        },
      },
      published: true,
    },
    select: {
      id: true,
      displayName: true,
      name: true,
      shortDescription: true,
      tags: true,
      ...(lang ? packageTranslationSelect(lang) : {}),
      iconFile: {
        select: {
          id: true,
        },
      },
      user: {
        select: {
          Profile: {
            select: {
              userName: true,
            },
          },
        },
      },
      packagePricing: {
        where: currency
          ? {
              OR: [
                {
                  currency: {
                    equals: currency,
                    mode: "insensitive",
                  },
                },
                {
                  fallback: true,
                },
              ],
            }
          : {
              fallback: true,
            },
        select: {
          price: true,
          currency: true,
          fallback: true,
        },
      },
    },
  });
}

/*
  Newest first, matching the store listing: there is no download count or
  rating on Package, so recency is the only ranking the schema supports.
*/
export async function retrieveLatestPublishedPackages({
  take,
  lang,
  prisma,
}: {
  take: number;
  lang?: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return await db.package.findMany({
    where: {
      audience: "USER",
      published: true,
    },
    orderBy: {
      createdAt: "desc",
    },
    take,
    select: {
      id: true,
      name: true,
      displayName: true,
      shortDescription: true,
      iconFileId: true,
      ...(lang ? packageTranslationSelect(lang) : {}),
      user: {
        select: {
          Profile: {
            select: {
              userName: true,
              displayName: true,
            },
          },
        },
      },
    },
  });
}

export async function retrieveDevPackageByName({
  name,
  userId,
  prisma,
}: {
  name: string;
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.package.findFirst({
    where: {
      name: packageNameFilter(name),
      userId: userId,
    },
    select: {
      id: true,
      audience: true,
      name: true,
      displayName: true,
      description: true,
      shortDescription: true,
      published: true,
      webSite: true,
      tags: true,
      interval: true,
      // 編集画面は言語ごとの下書きを復元するため、全言語の翻訳を読む。
      PackageTranslation: {
        select: {
          lang: true,
          displayName: true,
          shortDescription: true,
          description: true,
        },
        orderBy: {
          lang: "asc",
        },
      },
      packagePricing: {
        select: {
          id: true,
          price: true,
          currency: true,
          fallback: true,
        },
      },
      user: {
        select: {
          Profile: {
            select: {
              userName: true,
            },
          },
        },
      },
      iconFile: {
        select: {
          id: true,
          objectKey: true,
        },
      },
      PackageScreenshot: {
        select: {
          order: true,
          file: {
            select: {
              id: true,
              objectKey: true,
            },
          },
        },
        orderBy: {
          order: "asc",
        },
      },
      Release: {
        select: {
          version: true,
          title: true,
          description: true,
          targetVersion: true,
          id: true,
          published: true,
          artifactLocked: true,
          downloads: true,
          ReleaseTranslation: {
            select: {
              lang: true,
              description: true,
            },
            orderBy: {
              lang: "asc",
            },
          },
          file: {
            select: {
              name: true,
            },
          },
        },
      },
    },
  });
}

export async function existsPackageName({
  name,
  prisma,
}: {
  name: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  const count = await db.package.count({
    where: {
      name: packageNameFilter(name),
    },
  });
  return (
    count || (await db.publishedPackageVersion.count({ where: { name: normalizeNugetId(name) } }))
  );
}

/**
 * Why a new package cannot take this ID, or null when it can. It asks what existsPackageName asks, and tells
 * the two answers apart: another package has the ID ("taken"), or the ID was published before and stays
 * reserved after its package was deleted ("reserved").
 */
export async function findPackageNameConflict({
  name,
  prisma,
}: {
  name: string;
  prisma?: PrismaTransaction;
}): Promise<"taken" | "reserved" | null> {
  const db = prisma || (await getDb());
  if (await db.package.count({ where: { name: packageNameFilter(name) } })) return "taken";
  if (await db.publishedPackageVersion.count({ where: { name: normalizeNugetId(name) } })) {
    return "reserved";
  }
  return null;
}

export async function createDevPackage({
  name,
  audience = "USER",
  userId,
  prisma,
}: {
  name: string;
  audience?: "USER" | "DEVELOPMENT";
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const run = async (db: PrismaTransaction) => {
    await assertPackageIdNotReserved(db, name);
    return db.package.create({
      data: {
        name,
        audience,
        userId,
        description: "",
        shortDescription: "",
        webSite: "",
        published: false,
      },
    });
  };
  return prisma ? run(prisma) : startRetryableTransaction(run);
}

export async function getUserIdFromPackageId({
  packageId,
  prisma,
}: {
  packageId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return (
    await db.package.findFirst({
      where: {
        id: packageId,
      },
      select: {
        userId: true,
      },
    })
  )?.userId;
}

export async function getPackageNameFromPackageId({
  packageId,
  prisma,
}: {
  packageId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return (
    await db.package.findFirst({
      where: {
        id: packageId,
      },
      select: {
        name: true,
      },
    })
  )?.name;
}

export async function updateDevPackageDisplay({
  packageId,
  displayName,
  shortDescription,
  prisma,
}: {
  packageId: string;
  displayName: string;
  shortDescription: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.package.update({
    where: {
      id: packageId,
      audience: "USER",
    },
    data: {
      displayName: displayName,
      shortDescription: shortDescription,
    },
    select: {
      name: true,
    },
  });
}

export async function updateDevPackageDescription({
  packageId,
  description,
  prisma,
}: {
  packageId: string;
  description: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.package.update({
    where: {
      id: packageId,
      audience: "USER",
    },
    data: {
      description: description,
    },
    select: {
      name: true,
    },
  });
}

export async function updateDevPackagePublished({
  published,
  packageId,
  prisma,
}: {
  published: boolean;
  packageId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.package.update({
    where: {
      id: packageId,
    },
    data: {
      published: published,
    },
    select: {
      name: true,
    },
  });
}

/** Publish a newly-uploaded dedicated icon and retire the previous file atomically. */
export async function replaceDevPackageIconFile({
  packageId,
  fileId,
  prisma,
}: {
  packageId: string;
  fileId: string;
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    const pkg = await tx.package.findUniqueOrThrow({
      where: { id: packageId },
      select: { name: true, userId: true, iconFileId: true },
    });
    if (pkg.iconFileId === fileId) return pkg;
    const replacement = await tx.file.findUnique({
      where: { id: fileId },
      select: { userId: true },
    });
    if (!replacement || replacement.userId !== pkg.userId) {
      throw new Error("Dedicated icon file is not owned by the package user");
    }
    const old = pkg.iconFileId
      ? await tx.file.findUnique({ where: { id: pkg.iconFileId }, select: { objectKey: true } })
      : null;
    await tx.package.update({ where: { id: packageId }, data: { iconFileId: fileId } });
    if (old) {
      await deleteUnreferencedFileWithStorageCleanup({
        fileId: pkg.iconFileId!,
        userId: pkg.userId,
        prisma: tx,
      });
    }
    return pkg;
  };
  return prisma ? run(prisma) : startRetryableTransaction(run);
}

export async function retrieveDevPackageScreenshots({
  packageId,
  prisma,
}: {
  packageId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.packageScreenshot.findMany({
    where: {
      packageId: packageId,
    },
    select: {
      order: true,
      fileId: true,
    },
    orderBy: {
      order: "asc",
    },
  });
}

export async function retrieveDevPackageLastScreenshotOrder({
  packageId,
  prisma,
}: {
  packageId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.packageScreenshot.findFirst({
    where: {
      packageId: packageId,
    },
    select: {
      order: true,
    },
    orderBy: {
      order: "desc",
    },
  });
}

export async function createDevPackageScreenshot({
  packageId,
  fileId,
  order,
  prisma,
}: {
  packageId: string;
  fileId: string;
  order: number;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  const ownership = await Promise.all([
    db.package.findUnique({ where: { id: packageId }, select: { userId: true } }),
    db.file.findUnique({ where: { id: fileId }, select: { userId: true } }),
  ]);
  if (!ownership[0] || !ownership[1] || ownership[0].userId !== ownership[1].userId) {
    throw new Error("Dedicated screenshot file is not owned by the package user");
  }
  return await db.packageScreenshot.upsert({
    where: { packageId_fileId: { packageId, fileId } },
    create: { packageId, fileId, order },
    update: { order },
  });
}

/**
 * Adds a just-stored file as a package's last screenshot, in the transaction that commits the file. That
 * transaction can run again after a lost response, so a file that is already a screenshot is left as it is.
 */
export async function appendDevPackageScreenshot({
  packageId,
  fileId,
  tx,
}: {
  packageId: string;
  fileId: string;
  tx: PrismaTransaction;
}) {
  const existing = await tx.packageScreenshot.findUnique({
    where: { packageId_fileId: { packageId, fileId } },
  });
  if (existing) return;
  // Serialize max(order)+1 allocation on the Package row. Cockroach turns concurrent
  // writers into a retryable transaction conflict before the unique order can diverge.
  const pkg = await tx.package.update({
    where: { id: packageId },
    data: { updatedAt: new Date() },
    select: { audience: true },
  });
  if (pkg?.audience === "DEVELOPMENT") {
    throw new PackageScreenshotAudienceError();
  }
  const currentCount = await tx.packageScreenshot.count({
    where: { packageId },
  });
  if (currentCount >= PACKAGE_SCREENSHOT_MAX_COUNT) {
    throw new PackageScreenshotLimitError();
  }
  const lastScreenshot = await retrieveDevPackageLastScreenshotOrder({
    packageId,
    prisma: tx,
  });
  await createDevPackageScreenshot({
    packageId,
    fileId,
    order: (lastScreenshot?.order ?? -1) + 1,
    prisma: tx,
  });
}

/** Replace one package's screenshot order without transiently violating its unique order. */
export async function reorderDevPackageScreenshots({
  packageId,
  orderedFileIds,
  prisma,
}: {
  packageId: string;
  orderedFileIds: string[];
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    await tx.package.update({
      where: { id: packageId },
      data: { updatedAt: new Date() },
    });
    const current = await tx.packageScreenshot.findMany({
      where: { packageId },
      select: { fileId: true },
    });
    const expected = new Set(current.map((item) => item.fileId));
    if (
      expected.size !== current.length ||
      orderedFileIds.length !== current.length ||
      new Set(orderedFileIds).size !== orderedFileIds.length ||
      orderedFileIds.some((fileId) => !expected.has(fileId))
    ) {
      throw new Error("Package screenshot order changed before publication");
    }

    for (let index = 0; index < current.length; index++) {
      await tx.packageScreenshot.update({
        where: { packageId_fileId: { packageId, fileId: current[index]!.fileId } },
        data: { order: -(index + 1) },
      });
    }
    for (let index = 0; index < orderedFileIds.length; index++) {
      await tx.packageScreenshot.update({
        where: { packageId_fileId: { packageId, fileId: orderedFileIds[index]! } },
        data: { order: index },
      });
    }
  };
  return prisma ? run(prisma) : startRetryableTransaction(run);
}

export async function getPackageTags({ packageId }: { packageId: string }): Promise<string[]> {
  const pkg = await (
    await getDb()
  ).package.findUnique({ where: { id: packageId }, select: { tags: true } });
  return pkg?.tags ?? [];
}

export async function updateDevPackageTags({
  packageId,
  tags,
  prisma,
}: {
  packageId: string;
  tags: string[];
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.package.update({
    where: {
      id: packageId,
      audience: "USER",
    },
    data: {
      tags: tags,
    },
    select: {
      name: true,
    },
  });
}

/** Remove a screenshot relation and its file with a durable cleanup receipt. */
export async function deleteDevPackageScreenshotAndFile({
  packageId,
  fileId,
  prisma,
}: {
  packageId: string;
  fileId: string;
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    const relation = await tx.packageScreenshot.findUnique({
      where: { packageId_fileId: { packageId, fileId } },
      select: {
        package: { select: { userId: true } },
        file: { select: { userId: true } },
      },
    });
    if (!relation || relation.package.userId !== relation.file.userId) {
      throw new Error("Package screenshot relation was not found");
    }
    const deleted = await tx.packageScreenshot.deleteMany({ where: { packageId, fileId } });
    if (deleted.count !== 1) {
      throw new Error("Package screenshot relation changed before deletion");
    }
    await deleteUnreferencedFileWithStorageCleanup({
      fileId,
      userId: relation.package.userId,
      prisma: tx,
    });
  };
  return prisma ? run(prisma) : startRetryableTransaction(run);
}

// Package deletion cascades Release / PackageScreenshot rows and retires their
// files in one transaction. Prisma's 5 s default is too tight behind Hyperdrive.
const DEV_PACKAGE_DELETION_TRANSACTION = { maxWait: 5_000, timeout: 20_000 } as const;

export async function deleteDevPackage({
  packageId,
  prisma,
}: {
  packageId: string;
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    const pkg = await tx.package.findUniqueOrThrow({
      where: { id: packageId },
      select: {
        userId: true,
        iconFile: { select: { id: true, userId: true } },
        PackageScreenshot: {
          select: { file: { select: { id: true, userId: true } } },
        },
        Release: {
          select: { file: { select: { id: true, userId: true } } },
        },
      },
    });
    const ownedFileIds = new Set<string>();
    for (const file of [
      pkg.iconFile,
      ...pkg.PackageScreenshot.map((item) => item.file),
      ...pkg.Release.map((item) => item.file),
    ]) {
      if (file?.userId === pkg.userId) ownedFileIds.add(file.id);
    }
    await preparePackageDeletionOutboxes({ packageId, prisma: tx });
    const deleted = await tx.package.delete({ where: { id: packageId } });
    // One round trip per release or screenshot does not fit the interactive
    // transaction timeout once a package has accumulated a few dozen files.
    await deleteUnreferencedFilesWithStorageCleanup({
      fileIds: [...ownedFileIds],
      userId: pkg.userId,
      prisma: tx,
    });
    return deleted;
  };
  return prisma
    ? await run(prisma)
    : await startRetryableTransaction(run, DEV_PACKAGE_DELETION_TRANSACTION);
}

export async function upsertPackagePricings({
  packageId,
  pricings,
  prisma,
}: {
  packageId: string;
  pricings: { currency: string; price: number; fallback: boolean }[];
  prisma?: PrismaTransaction;
}) {
  const run = async (tx: PrismaTransaction) => {
    await tx.packagePricing.deleteMany({
      where: { packageId },
    });
    if (pricings.length > 0) {
      await tx.packagePricing.createMany({
        data: pricings.map((p) => ({
          packageId,
          currency: p.currency,
          price: p.price,
          fallback: p.fallback,
        })),
      });
    }
  };
  if (prisma) {
    await run(prisma);
  } else {
    const db = await getDb();
    await db.$transaction(run);
  }
}

export async function updatePackageInterval({
  packageId,
  interval,
  prisma,
}: {
  packageId: string;
  interval: PaymentInterval | null;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.package.update({
    where: { id: packageId },
    data: { interval },
    select: { name: true },
  });
}
