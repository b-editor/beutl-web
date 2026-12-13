import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The Worker bindings and execution context of the request being handled.
 *
 * vinext reads bindings through `cloudflare:workers`, which holds the raw
 * bindings: Secrets Store values stay unresolved objects there, and every
 * request sees the same `env`. The Worker entry (worker/index.ts) instead
 * resolves the secrets and adjusts per-request bindings (such as dropping
 * IMAGES where transforms are not allowed) before handing the request to
 * vinext, and runs vinext inside `runWithCloudflareContext` so application
 * code reads that adjusted `env`.
 */
export interface CloudflareContext<Env = CloudflareEnv> {
  env: Env;
  ctx: WorkerExecutionContext;
}

/** The part of the Worker's ExecutionContext that application code uses. */
export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

declare global {
  /**
   * The application's bindings, declared by each app's
   * worker-configuration.d.ts. Empty in packages that have none.
   */
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface CloudflareEnv {}
}

// One storage per isolate, even if the bundler ends up with two copies of this
// module (the Worker entry and the RSC environment are bundled separately in
// development).
const STORAGE_KEY = Symbol.for("beutl.cloudflare-context");
type GlobalWithStorage = typeof globalThis & {
  [STORAGE_KEY]?: AsyncLocalStorage<CloudflareContext<unknown>>;
};

function storage(): AsyncLocalStorage<CloudflareContext<unknown>> {
  const global = globalThis as GlobalWithStorage;
  global[STORAGE_KEY] ??= new AsyncLocalStorage();
  return global[STORAGE_KEY];
}

/** Runs `work` with `context` as the value of `getCloudflareContext()`. */
export function runWithCloudflareContext<T, Env>(
  context: CloudflareContext<Env>,
  work: () => T,
): T {
  return storage().run(context as CloudflareContext<unknown>, work);
}

/**
 * Returns the current request's bindings and execution context. Throws outside
 * a request handled by the Worker entry (unit tests, build-time prerendering).
 *
 * The `{ async: true }` form exists for call sites written against
 * `@opennextjs/cloudflare`; it resolves to the same value.
 */
export function getCloudflareContext<Env = CloudflareEnv>(options: {
  async: true;
}): Promise<CloudflareContext<Env>>;
export function getCloudflareContext<Env = CloudflareEnv>(): CloudflareContext<Env>;
export function getCloudflareContext<Env = CloudflareEnv>(options?: {
  async?: boolean;
}): CloudflareContext<Env> | Promise<CloudflareContext<Env>> {
  const context = storage().getStore() as CloudflareContext<Env> | undefined;
  if (options?.async) {
    return context ? Promise.resolve(context) : Promise.reject(new Error(missingContextMessage));
  }
  if (!context) throw new Error(missingContextMessage);
  return context;
}

const missingContextMessage =
  "The Cloudflare request context is not available. It is set by the Worker entry (worker/index.ts) for each request.";
