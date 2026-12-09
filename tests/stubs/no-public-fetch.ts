// Fails a test that lets a request leave the machine, so a lookup nobody faked
// shows up as a failing test rather than as a dependency on someone else's
// server.
//
// Refusing the request is not enough on its own. Code such as the AI price
// lookup catches a failed request and carries on with a default, and the test
// passes at another price. The request is therefore recorded here and the test
// is failed once it has finished.
import { afterEach, expect } from "vite-plus/test";

// The opt-in live checks exist to reach the real services.
const LIVE_TEST = /[\\/]tests[\\/]integration[\\/]|[.-]live\.test\.ts$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function publicTarget(input: RequestInfo | URL): string | null {
  const raw =
    typeof input === "object" && "url" in input ? input.url : String(input);
  let url: URL;
  try {
    // A browser-like environment resolves a relative URL against the page.
    url = new URL(raw, globalThis.location?.href);
  } catch {
    // Not an absolute address: the environment's fetch rejects it by itself.
    return null;
  }
  const overHttp = url.protocol === "http:" || url.protocol === "https:";
  return overHttp && !LOOPBACK_HOSTS.has(url.hostname) ? url.href : null;
}

if (!LIVE_TEST.test(expect.getState().testPath ?? "")) {
  const realFetch = globalThis.fetch;
  const escaped: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = publicTarget(input);
    if (target === null) return await realFetch(input, init);
    escaped.push(target);
    throw new Error(`A test must not reach ${target}: fake the response.`);
  }) as typeof fetch;

  afterEach(() => {
    expect(escaped.splice(0), "requests to a public host").toEqual([]);
  });
}
