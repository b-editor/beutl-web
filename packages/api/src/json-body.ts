import {
  boundedBody,
  MAX_API_JSON_REQUEST_BYTES,
  RequestBodyLimitExceededError,
} from "@beutl/core";

function requestExceedsBodyLimit(request: Request, maximumBytes: number): boolean {
  const header = request.headers.get("content-length");
  if (!header) return false;
  const contentLength = Number(header);
  return Number.isFinite(contentLength) && contentLength > maximumBytes;
}

function boundedRequestBody(request: Request, maximumBytes: number): Request {
  if (!request.body) return request;
  const body = boundedBody(request.body, maximumBytes);
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body,
    signal: request.signal,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
}

/** Whether an error, or anything it wraps, says that a body crossed its limit. */
export function isBodyLimitExceeded(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5; depth++) {
    if (current instanceof RequestBodyLimitExceededError) return true;
    if (typeof current !== "object" || current === null || !("cause" in current)) {
      return false;
    }
    current = current.cause;
  }
  return false;
}

export async function parseJsonWithBodyLimit<T>(
  request: { raw: Request; json(): Promise<T> },
  maximumBytes = MAX_API_JSON_REQUEST_BYTES,
): Promise<T> {
  if (requestExceedsBodyLimit(request.raw, maximumBytes)) {
    throw new RequestBodyLimitExceededError();
  }
  request.raw = boundedRequestBody(request.raw, maximumBytes);
  return await request.json();
}
