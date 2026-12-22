type Counter = { key: string; count: number; expiresAt: Date };

/** The AuthEmailRateLimit table in memory, for tests that run the real limiter. */
export function createRateLimitCounters() {
  const rows = new Map<string, Counter>();
  return {
    rows,
    authEmailRateLimit: {
      findUnique: async ({ where }: { where: { key: string } }) => rows.get(where.key) ?? null,
      findMany: async () => [],
      upsert: async ({ create }: { create: Counter }) => {
        rows.set(create.key, { ...create });
      },
      update: async ({
        where,
        data,
      }: {
        where: { key: string };
        data: { count: { increment: number } };
      }) => {
        rows.get(where.key)!.count += data.count.increment;
      },
    },
  };
}
