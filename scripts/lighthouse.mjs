import assert from "node:assert/strict";
import { createServer } from "node:net";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Run from an app package directory (e.g. apps/web, which defines the
// `lighthouse` script) after its Worker build. Audits the built Worker
// served locally by workerd, mobile emulation, and writes the median
// run's Lighthouse JSON/HTML reports plus summary.json to .lighthouse/.
//
// Thresholds are regression alarms relative to the measured baseline in
// docs/performance.md, not Core Web Vitals "good" targets: the landing
// pages' LCP element is the showcase <video>, so their baseline LCP is
// far above 2.5 s and varies widely between runs (7.7-11.6 s across
// measurement sessions) while the performance score stays stable,
// so the landing LCP alarm sits above that range. Below-
// threshold results warn by default; set LIGHTHOUSE_STRICT=1 to fail
// instead. LIGHTHOUSE_RUNS overrides the number of runs per page
// (median is reported).
const PAGES = [
  {
    path: "/en",
    thresholds: { performance: 60, lcpMs: 12_000, cls: 0.1, tbtMs: 300 },
  },
  {
    path: "/ja",
    thresholds: { performance: 60, lcpMs: 12_000, cls: 0.1, tbtMs: 300 },
  },
  {
    path: "/en/account/sign-in",
    thresholds: { performance: 90, lcpMs: 2_500, cls: 0.1, tbtMs: 200 },
  },
];
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"];
const runs = readRuns();
const strict = ["1", "true"].includes((process.env.LIGHTHOUSE_STRICT ?? "").toLowerCase());

const requireApp = createRequire(resolve("package.json"));
const { unstable_dev, experimental_readRawConfig } = requireApp("wrangler");
const requireWrangler = createRequire(requireApp.resolve("wrangler"));
const { Miniflare, convertV4MiniflareOptions } = requireWrangler("miniflare");
const { default: lighthouse } = await import(pathToFileURL(requireApp.resolve("lighthouse")).href);
// chrome-launcher ships with lighthouse; resolve it through lighthouse
// itself because pnpm does not hoist it into this package.
const requireLighthouse = createRequire(requireApp.resolve("lighthouse/package.json"));
const chromeLauncher = requireLighthouse("chrome-launcher");

// Use the built vinext Worker, not the handler stub used by unit tests.
// These unauthenticated pages need no database or production credentials.
const configPath = "dist/server/wrangler.json";
process.env.WRANGLER_SEND_METRICS = "false";
process.env.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = "false";
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_BEUTL_DATABASE_HYPERDRIVE =
  "postgresql://unused:unused@127.0.0.1:1/unused";
const persistTo = await mkdtemp(join(tmpdir(), "beutl-lighthouse-"));
const outDir = resolve(process.env.LIGHTHOUSE_OUTPUT_DIR ?? ".lighthouse");
let worker;
try {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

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
      await api.create(`worker-lighthouse-only-${binding}`);
    }
  } finally {
    await seed.dispose();
  }

  const port = await freePort();
  worker = await unstable_dev(entry, {
    config: configPath,
    local: true,
    port,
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
  for (const page of PAGES) {
    const response = await worker.fetch(page.path, {
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    assert.equal(
      response.status,
      200,
      `${page.path}: Worker returned ${response.status} before Lighthouse ran`,
    );
    await response.text();
  }

  const summaries = [];
  const failures = [];
  for (const page of PAGES) {
    const url = `http://127.0.0.1:${port}${page.path}`;
    const results = [];
    for (let run = 1; run <= runs; run += 1) {
      console.log(`Lighthouse ${page.path} (run ${run}/${runs})...`);
      results.push(await audit(url, page.path, run));
    }
    const summary = summarize(page, results);
    summaries.push(summary);
    const slug = page.path.replace(/\//gu, "_") || "_";
    const [jsonReport, htmlReport] = Array.isArray(summary.medianResult.report)
      ? summary.medianResult.report
      : [summary.medianResult.report, undefined];
    await writeFile(join(outDir, `${slug}.json`), jsonReport ?? "");
    if (htmlReport) await writeFile(join(outDir, `${slug}.html`), htmlReport);
    await writeFile(
      join(outDir, "summary.json"),
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          runs,
          strict,
          pages: summaries.map((s) => ({
            path: s.path,
            thresholds: s.thresholds,
            runs: s.runs,
            scores: s.scores,
            median: s.median,
            allRuns: s.allRuns,
          })),
        },
        null,
        2,
      )}\n`,
    );
    failures.push(...checkThresholds(summary));
  }

  await printSummary(summaries, failures);
  if (failures.length > 0 && strict) {
    console.error(`Lighthouse thresholds failed (${failures.length}); see warnings above.`);
    process.exitCode = 1;
  }
} finally {
  await worker?.stop();
  await rm(persistTo, { recursive: true, force: true });
}

// A single Lighthouse run occasionally fails to record its trace
// (NO_NAVSTART) or times out when several audits share one Chrome
// instance, as happened on CI. Launch a fresh Chrome per attempt,
// like separate CLI invocations, and retry a few times so one flake
// does not abort the whole measurement; a persistent failure (for
// example Chrome missing entirely) still fails the job.
async function audit(url, path, run) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let chrome;
    try {
      chrome = await chromeLauncher.launch({
        chromeFlags: ["--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
      });
      const result = await lighthouse(
        url,
        {
          port: chrome.port,
          output: ["json", "html"],
          logLevel: "error",
          onlyCategories: CATEGORIES,
          formFactor: "mobile",
        },
        {
          extends: "lighthouse:default",
          settings: { onlyCategories: CATEGORIES, formFactor: "mobile" },
        },
      );
      const runtimeError = result?.lhr?.runtimeError;
      const complete = CATEGORIES.every(
        (id) => typeof result?.lhr?.categories?.[id]?.score === "number",
      );
      if (complete && !runtimeError) return result;
      lastError = runtimeError
        ? `${runtimeError.code}: ${runtimeError.message}`
        : "result is missing category scores";
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    } finally {
      await chrome?.kill();
    }
    console.warn(`${path} run ${run}, attempt ${attempt}: Lighthouse failed (${lastError}).`);
  }
  throw new Error(`${path} run ${run}: Lighthouse failed after 3 attempts: ${lastError}`);
}

function readRuns() {
  const raw = process.env.LIGHTHOUSE_RUNS;
  if (raw === undefined) return 3;
  const value = Number(raw);
  assert.ok(
    Number.isInteger(value) && value >= 1 && value <= 5,
    `LIGHTHOUSE_RUNS must be an integer between 1 and 5, got ${JSON.stringify(raw)}`,
  );
  return value;
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolvePort(port)));
    });
  });
}

function metric(result, id) {
  const audit = result.lhr.audits[id];
  assert.ok(audit && typeof audit.numericValue === "number", `Missing audit ${id}`);
  return audit.numericValue;
}

function score(result, id) {
  const category = result.lhr.categories[id];
  assert.ok(category && typeof category.score === "number", `Missing category ${id}`);
  return category.score;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarize(page, results) {
  const metrics = {
    performance: results.map((r) => score(r, "performance")),
    accessibility: results.map((r) => score(r, "accessibility")),
    bestPractices: results.map((r) => score(r, "best-practices")),
    seo: results.map((r) => score(r, "seo")),
    lcpMs: results.map((r) => metric(r, "largest-contentful-paint")),
    cls: results.map((r) => metric(r, "cumulative-layout-shift")),
    tbtMs: results.map((r) => metric(r, "total-blocking-time")),
    fcpMs: results.map((r) => metric(r, "first-contentful-paint")),
    bytes: results.map((r) => metric(r, "total-byte-weight")),
  };
  const medianPerformance = median(metrics.performance);
  const medianResult = results.reduce((best, result) =>
    Math.abs(score(result, "performance") - medianPerformance) <
    Math.abs(score(best, "performance") - medianPerformance)
      ? result
      : best,
  );
  return {
    path: page.path,
    thresholds: page.thresholds,
    runs: results.length,
    scores: {
      performance: Math.round(medianPerformance * 100),
      accessibility: Math.round(median(metrics.accessibility) * 100),
      bestPractices: Math.round(median(metrics.bestPractices) * 100),
      seo: Math.round(median(metrics.seo) * 100),
    },
    median: {
      lcpMs: Math.round(median(metrics.lcpMs)),
      cls: Math.round(median(metrics.cls) * 1000) / 1000,
      tbtMs: Math.round(median(metrics.tbtMs)),
      fcpMs: Math.round(median(metrics.fcpMs)),
      bytes: Math.round(median(metrics.bytes)),
    },
    allRuns: results.map((result, index) => ({
      run: index + 1,
      performance: Math.round(score(result, "performance") * 100),
      lcpMs: Math.round(metric(result, "largest-contentful-paint")),
      cls: Math.round(metric(result, "cumulative-layout-shift") * 1000) / 1000,
      tbtMs: Math.round(metric(result, "total-blocking-time")),
    })),
    medianResult,
  };
}

function checkThresholds(summary) {
  const { thresholds } = summary;
  const checks = [
    {
      label: `performance ${summary.scores.performance} < ${thresholds.performance}`,
      failed: summary.scores.performance < thresholds.performance,
    },
    {
      label: `LCP ${summary.median.lcpMs}ms > ${thresholds.lcpMs}ms`,
      failed: summary.median.lcpMs > thresholds.lcpMs,
    },
    {
      label: `CLS ${summary.median.cls} > ${thresholds.cls}`,
      failed: summary.median.cls > thresholds.cls,
    },
    {
      label: `TBT ${summary.median.tbtMs}ms > ${thresholds.tbtMs}ms`,
      failed: summary.median.tbtMs > thresholds.tbtMs,
    },
  ];
  return checks.filter(({ failed }) => failed).map(({ label }) => `${summary.path}: ${label}`);
}

async function printSummary(summaries, failures) {
  const lines = [
    "",
    `## Lighthouse (mobile, median of ${runs} run${runs === 1 ? "" : "s"})`,
    "",
    "| Page | Perf | A11y | Best practices | SEO | LCP | CLS | TBT | FCP |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...summaries.map(
      (s) =>
        `| ${s.path} | ${s.scores.performance} | ${s.scores.accessibility} | ${s.scores.bestPractices} | ${s.scores.seo} | ${(s.median.lcpMs / 1000).toFixed(1)}s | ${s.median.cls} | ${s.median.tbtMs}ms | ${(s.median.fcpMs / 1000).toFixed(1)}s |`,
    ),
    "",
  ];
  for (const failure of failures) {
    if (process.env.GITHUB_ACTIONS === "true") {
      console.log(`::warning title=Lighthouse threshold::${failure}`);
    }
    lines.push(`- ⚠️ ${failure}`);
  }
  if (failures.length === 0) lines.push("- All thresholds passed.");
  if (!strict && failures.length > 0) {
    lines.push("", "Warnings only; set `LIGHTHOUSE_STRICT=1` to fail on these.");
  }
  const text = `${lines.join("\n")}\n`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, text);
  }
}
