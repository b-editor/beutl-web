import {
  boundedBody,
  MAX_REQUEST_BODY_BYTES,
  REMOTE_TRANSFER_FILE_PATH,
  requestBodyLimit,
} from "@beutl/core";
import { fileTooLargeApiResponse } from "./error";

const BODYLESS_METHODS = new Set(["GET", "HEAD"]);

type FixedLengthStreamConstructor = new (
  expectedLength: number,
) => TransformStream<Uint8Array, Uint8Array>;

function isStorageUploadPartPut(pathname: string, method: string): boolean {
  return (
    method === "PUT" && /^\/api\/internal\/storage\/uploads\/[^/]+\/parts\/[^/]+$/u.test(pathname)
  );
}

function keepsDeclaredLength(pathname: string, method: string): boolean {
  return (
    isStorageUploadPartPut(pathname, method) ||
    (method === "PUT" && REMOTE_TRANSFER_FILE_PATH.test(pathname))
  );
}

type WorkerContext = unknown;
type WorkerEnvironment = unknown;
type DownstreamFetch = (
  request: Request,
  env: WorkerEnvironment,
  context: WorkerContext,
) => Promise<Response>;

/** Guard an OpenNext request before its generated handler buffers the body. */
export async function fetchWithBodyLimit(
  request: Request,
  env: WorkerEnvironment,
  context: WorkerContext,
  downstream: DownstreamFetch,
  maximum = MAX_REQUEST_BODY_BYTES,
): Promise<Response> {
  if (BODYLESS_METHODS.has(request.method) || !request.body) {
    return await downstream(request, env, context);
  }

  const pathname = new URL(request.url).pathname;
  const limit = Math.min(
    maximum,
    requestBodyLimit(pathname, request.method, request.headers.get("content-type")),
  );
  const declared = request.headers.get("content-length");
  let declaredLength: number | null = null;
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isSafeInteger(length) || length < 0 || length > limit) {
      return await fileTooLargeApiResponse();
    }
    declaredLength = length;
  }

  let bodyLimitExceeded = false;
  const headers = new Headers(request.headers);
  // Preserve a validated Content-Length for streamed storage part uploads so
  // the route handler can pass the exact length to R2 without buffering, while
  // capping the stream at that declared length so extra bytes still return 413.
  const preserveStoragePartLength =
    declaredLength !== null && keepsDeclaredLength(pathname, request.method);
  const streamLimit = preserveStoragePartLength ? declaredLength! : limit;
  if (preserveStoragePartLength) {
    headers.set("content-length", String(declaredLength));
  } else {
    // Do not trust a declared length after wrapping the stream.
    headers.delete("content-length");
  }
  const stream = boundedBody(request.body, streamLimit, () => {
    bodyLimitExceeded = true;
  });
  let body: ReadableStream<Uint8Array> = stream;
  if (preserveStoragePartLength) {
    // R2's uploadPart() requires a stream with a known length in workerd;
    // wrapping the bounded stream in FixedLengthStream preserves streaming
    // without buffering while satisfying workerd's known-length requirement.
    const FixedLengthStreamCtor = (
      globalThis as { FixedLengthStream?: FixedLengthStreamConstructor }
    ).FixedLengthStream;
    if (typeof FixedLengthStreamCtor === "function") {
      const fixed = new FixedLengthStreamCtor(declaredLength!);
      void stream.pipeTo(fixed.writable).catch(() => {
        // Downstream reads fixed.readable and observes the abort; suppress only
        // the duplicate unhandled rejection from pipeTo().
      });
      body = fixed.readable;
    }
  }
  const bounded = new Request(request.url, {
    method: request.method,
    headers,
    body,
    signal: request.signal,
    duplex: "half",
  } as RequestInit & { duplex: "half" });

  try {
    const response = await downstream(bounded, env, context);
    return bodyLimitExceeded ? await fileTooLargeApiResponse() : response;
  } catch (error) {
    if (bodyLimitExceeded) return await fileTooLargeApiResponse();
    throw error;
  }
}
