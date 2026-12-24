import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const requireApp = createRequire(resolve("package.json"));
const { unstable_dev, experimental_readRawConfig } = requireApp("wrangler");
const requireWrangler = createRequire(requireApp.resolve("wrangler"));
const { Miniflare, convertV4MiniflareOptions } = requireWrangler("miniflare");

// Use the built vinext Worker, not the handler stub used by unit tests.
// These unauthenticated pages need no database or production credentials.
const configPath = "dist/server/wrangler.json";
process.env.WRANGLER_SEND_METRICS = "false";
process.env.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = "false";
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_BEUTL_DATABASE_HYPERDRIVE =
  "postgresql://unused:unused@127.0.0.1:1/unused";
const persistTo = await mkdtemp(join(tmpdir(), "beutl-next-runtime-"));
let worker;
try {
  const { rawConfig } = experimental_readRawConfig({ config: configPath });
  const entry = resolve(dirname(configPath), rawConfig.main);
  const secrets = rawConfig.secrets_store_secrets ?? [];
  const seed = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch() { return new Response(null); } }",
      resourcePersistencePath: join(persistTo, "v3"),
      secretsStoreSecrets: Object.fromEntries(
        secrets.map(({ binding, ...secret }) => [binding, secret]),
      ),
    }),
  );
  try {
    for (const { binding } of secrets) {
      const api = (await seed.getSecretsStoreSecretAPI(binding))();
      await api.create(`worker-runtime-check-only-${binding}`);
    }
  } finally {
    await seed.dispose();
  }

  worker = await unstable_dev(entry, {
    config: configPath,
    local: true,
    port: 0,
    inspectorPort: 0,
    persist: true,
    persistTo,
    logLevel: "error",
    vars: {
      BETTER_AUTH_URL: "https://validation.example.com",
      METADATA_BASE_URL: "https://validation.example.com",
    },
    experimental: {
      disableExperimentalWarning: true,
      watch: false,
    },
  });
  const pages = [
    ["/en/account/verify-request", "Check your email"],
    ["/en/account/sign-in", 'name="email"'],
    // OpenNext's Node.js proxy support is experimental: @opennextjs/cloudflare
    // 1.20.18 answered every request carrying a Cookie header with a 500.
    ["/en/account/sign-in", 'name="email"', { cookie: "beutl-runtime-check=1" }],
  ];
  if (rawConfig.name === "beutl-web") {
    const preview = `/preview/${"a".repeat(64)}/00000000-0000-0000-0000-000000000001`;
    pages.push([preview, 'id="viewer"'], [`/en${preview}`, 'aria-label="Mobile preview"']);
  }
  for (const [path, expected, headers] of pages) {
    const response = await worker.fetch(path, {
      redirect: "manual",
      headers,
      signal: AbortSignal.timeout(30_000),
    });
    const html = await response.text();
    assert.equal(response.status, 200, `${path}: ${html.slice(0, 1500)}`);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html/);
    assert.ok(
      html.includes(expected),
      `${path}: missing rendered page content; labels: ${html.match(/aria-label="[^"]*"/gu)?.join(", ")}`,
    );
    assert.ok(!html.includes('id="__next_error__"'), `${path}: Next.js rendered an error`);
    console.log(`Worker rendered ${path}${headers ? " with a Cookie header" : ""} successfully.`);
  }
  // Only the Web Worker is minified with ASCII output; the Admin Worker keeps
  // default Vite output so comments and non-ASCII literals remain.
  if (rawConfig.name === "beutl-web") {
    await assertMetadataInHead();
    await assertOneByteBundle();
  }
} finally {
  await worker?.stop();
  await rm(persistTo, { recursive: true, force: true });
}

/**
 * Google ignores canonical and hreflang links outside <head>. For user agents
 * that `htmlLimitedBots` does not match, the framework streams what
 * generateMetadata returns into <body> instead, and by default Googlebot is one
 * of them.
 */
async function assertMetadataInHead() {
  const path = "/en/docs/terms";
  const response = await worker.fetch(path, {
    redirect: "manual",
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    },
    signal: AbortSignal.timeout(30_000),
  });
  const html = await response.text();
  assert.equal(response.status, 200, `${path}: ${html.slice(0, 1500)}`);
  const headEnd = html.indexOf("</head>");
  assert.ok(headEnd > 0, `${path}: no </head> in the response`);
  const head = html.slice(0, headEnd);
  for (const tag of [
    "<title>",
    '<meta name="description"',
    '<meta property="og:title"',
    '<link rel="canonical"',
    '<link rel="alternate" hreflang="ja"',
    '<link rel="alternate" hreflang="x-default"',
  ]) {
    assert.ok(head.toLowerCase().includes(tag), `${path}: ${tag} is not inside <head>`);
  }
  console.log(`Worker rendered the metadata of ${path} inside <head> for Googlebot.`);
}

/**
 * workerd copies the bundle onto the V8 heap, and a single character above
 * U+00FF makes V8 hold the whole source as UTF-16, at twice the bytes.
 * Minifying drops the comments and escapes string literals, but esbuild leaves
 * regular expression literals as written, so a dependency can still bring one.
 */
async function collectJsFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectJsFiles(full)));
    } else if (entry.isFile() && /\.[cm]?js$/u.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

async function assertOneByteBundle() {
  const outdir = await mkdtemp(join(tmpdir(), "beutl-worker-bundle-"));
  try {
    const wrangler = join(
      dirname(requireApp.resolve("wrangler/package.json")),
      "bin",
      "wrangler.js",
    );
    execFileSync(
      process.execPath,
      [wrangler, "deploy", "--dry-run", "--outdir", outdir, "--config", configPath],
      {
        env: { ...process.env, WRANGLER_LOG: "error" },
        stdio: ["ignore", "ignore", "inherit"],
      },
    );
    const jsFiles = await collectJsFiles(outdir);
    assert.ok(jsFiles.length > 0, "Expected at least one emitted JavaScript module");
    let totalLength = 0;
    const findings = [];
    for (const file of jsFiles) {
      const source = await readFile(file, "utf8");
      totalLength += source.length;
      const wide = [...source.matchAll(/[^\x00-\xff]/gu)];
      if (wide.length > 0) {
        const rel = relative(outdir, file);
        for (const { 0: character, index } of wide.slice(0, 5)) {
          findings.push(
            `  ${rel}: U+${character.codePointAt(0).toString(16).toUpperCase()} in ...${source.slice(Math.max(0, index - 60), index + 20)}...`,
          );
        }
      }
    }
    const size = `${(totalLength / 1e6).toFixed(1)} MB`;
    assert.equal(
      findings.length,
      0,
      [
        `The ${size} Worker bundle (${jsFiles.length} modules) has characters above U+00FF, so V8 holds them as UTF-16:`,
        ...findings.slice(0, 10),
      ].join("\n"),
    );
    console.log(
      `Worker bundle is ${size} across ${jsFiles.length} modules, every character within U+00FF.`,
    );
  } finally {
    await rm(outdir, { recursive: true, force: true });
  }
}
