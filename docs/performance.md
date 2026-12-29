# Web performance: Lighthouse measurements and CI

Lab measurements (Lighthouse) of the public Web app, the CI job that
repeats them on every pull request, and the findings that came out of
the first measurement. There is no first-party field-data (RUM)
collection in this repository: `web-vitals` appears only as a
transitive dependency, and no beacon is sent. Everything below is lab
data, which grades pages under Lighthouse's simulated mobile
throttling; it is not a substitute for CrUX or analytics field data.

## How to measure locally

```bash
vp run --filter @beutl/web build
vp run --filter @beutl/web lighthouse
```

The build is required: `scripts/lighthouse.mjs` serves the built
Worker (`dist/server/wrangler.json`) locally in workerd, the same way
`check:runtime` does, then audits it with headless Chrome (mobile
emulation, simulated throttling). Chrome is found via `CHROME_PATH`
or the usual system locations; on GitHub's `ubuntu-24.04` runners it
is preinstalled. Each page is audited three times and the median is
reported (`LIGHTHOUSE_RUNS=1..5` overrides). Every run's JSON/HTML
report plus a `summary.json` (per-metric medians and per-run values)
are written to `apps/web/.lighthouse/`, so any warning can be traced
to the exact runs behind it.
(git-ignored).

Only pages that render without a database or production
credentials can be audited this way, matching the constraint of
`check:runtime`: `/en`, `/ja`, and `/en/account/sign-in`. The store
listing, for example, returns HTTP 500 against the local Worker
without a database, so it is measured only in the production survey
below.

## CI

The `Lighthouse (Web)` job in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)
runs on pull requests (and manual `workflow_dispatch` runs): it
builds the Web Worker, runs the same script, writes the table to the
step summary, and uploads `apps/web/.lighthouse/` as a workflow
artifact.

It is **warn-only**: a below-threshold result becomes a
`::warning::` annotation and a step-summary note but does not fail
the job. Set `LIGHTHOUSE_STRICT=1` in the job to turn the same
thresholds into failures once the baselines below have improved.
A page that does not render at all (non-200 from the local Worker)
does fail, like `check:runtime`.

| Page                  | Performance |     LCP |   CLS |      TBT |
| --------------------- | ----------: | ------: | ----: | -------: |
| `/en`, `/ja`          |        ≥ 85 | ≤ 4.0 s | ≤ 0.1 | ≤ 300 ms |
| `/en/account/sign-in` |        ≥ 90 | ≤ 2.5 s | ≤ 0.1 | ≤ 200 ms |

These are regression alarms relative to the baselines below, not Core
Web Vitals "good" targets (LCP 2.5 s, CLS 0.1, TBT 200 ms). The landing
thresholds follow the landing page of 2026-12-30.

## Baseline measurements (2026-12-14)

Lighthouse 13.8.0, headless Chrome, one run per page against
production (`https://beutl.beditor.net`) unless noted.

### Production, mobile preset

| Page                  | Perf | A11y | Best practices | SEO |   FCP |   LCP |   TBT | CLS | Total bytes |
| --------------------- | ---: | ---: | -------------: | --: | ----: | ----: | ----: | --: | ----------: |
| `/en`                 |   85 |   96 |            100 |  92 | 1.4 s | 4.1 s | 50 ms |   0 |      7.9 MB |
| `/ja`                 |   84 |   96 |            100 |  92 | 1.4 s | 4.0 s | 10 ms |   0 |      7.9 MB |
| `/en/store`           |  100 |   93 |            100 |  92 | 1.3 s | 1.3 s |  0 ms |   0 |      0.6 MB |
| `/en/account/sign-in` |  100 |   91 |            100 |  92 | 1.1 s | 1.1 s |  0 ms |   0 |      0.5 MB |

Desktop preset, `/en`: Performance 96, LCP 1.3 s, TBT 0 ms, CLS 0,
5.8 MB.

### Local built Worker, mobile preset

Scores are the median of three runs per page and were identical in every
session. LCP is the range observed across all local runs that day; session
medians moved between 7.7 s and 11.3 s depending on when the showcase
video's frame painted.

| Page                  | Perf | A11y | Best practices | SEO |   FCP |        LCP |  TBT | CLS |
| --------------------- | ---: | ---: | -------------: | --: | ----: | ---------: | ---: | --: |
| `/en`                 |   75 |   96 |            100 |  92 | 1.4 s | 7.7–11.1 s | 0 ms |   0 |
| `/ja`                 |   75 |   96 |            100 |  92 | 1.5 s | 7.8–11.6 s | 0 ms |   0 |
| `/en/account/sign-in` |  100 |   91 |            100 |  92 | 1.2 s |      1.2 s | 0 ms |   0 |

Local numbers are worse than production for the landing pages: the
simulated network is the same, but the LCP timestamp depends on when
the showcase video's frame paints, which is slower and much more
variable when workerd streams the file locally. The performance
score (75) was stable across every run even when LCP jumped by
seconds, so the score was the more reliable local regression signal.

## New landing page, local built Worker (2026-12-30, CI baseline)

The landing page was replaced. Median of three runs, mobile preset:

| Page                  | Perf | A11y | Best practices | SEO |   FCP |   LCP |  TBT | CLS | Total bytes |
| --------------------- | ---: | ---: | -------------: | --: | ----: | ----: | ---: | --: | ----------: |
| `/en`                 |   98 |  100 |            100 | 100 | 1.4 s | 2.3 s | 8 ms |   0 |      6.2 MB |
| `/ja`                 |   98 |  100 |            100 | 100 | 1.4 s | 2.3 s | 4 ms |   0 |      6.4 MB |
| `/en/account/sign-in` |  100 |   97 |             96 |  66 | 1.2 s | 1.2 s | 0 ms |   0 |      0.5 MB |

The LCP element is the poster of the film at the top, and its time was
2.3 s in every run.

## Findings

These are observations from the baseline run, not fixes included
with the CI job:

1. **Landing LCP is the showcase video.** On `/en` and `/ja` the
   largest contentful paint element is the `<video>` in
   `showcase-section` (its poster, then its first frames). The page
   transfers `showcase.webm` (6.1 MB in production runs) plus
   posters of 642 KB (`showcase-poster.png`) and 513 KB
   (`agent-demo-poster.png`) in PNG at display sizes far below the
   image dimensions. That is the whole gap between the landing
   pages (LCP 4.0–4.1 s production, score 84–85) and the store and
   sign-in pages (score 100). The posters have since been converted
   to `.webp`. The landing page of 2026-12-30 no longer has this video:
   the poster of its first film is the largest element, and the films
   and screens further down load only when the visitor comes near them.
2. **CLS is 0 and TBT is at most 50 ms on every measured page**, in
   production and locally. Layout stability and lab main-thread
   blocking are not problems today; the CI thresholds keep them
   that way.
3. **SEO scored 92 everywhere** because the title, description,
   canonical and hreflang tags were inside `<body>`. For every user
   agent that `htmlLimitedBots` does not match, the framework streams
   what `generateMetadata` returns after the page, and Lighthouse only
   looks in `<head>`. Googlebot was in the same group, and Google
   ignores canonical and hreflang links outside `<head>`. Fixed on
   2026-12-24: `next.config.ts` matches every user agent, `/en` and
   `/ja` score 100, and `check:runtime` fails if the tags leave
   `<head>`. The first byte of `/ja` from the local Worker took the same
   27 ms with and without the setting.
4. **Accessibility:** `/en` scores 96; the `link-name` audit flags
   the account icon link in the header navigation, which has no
   accessible name. Sign-in scores 91.
5. **Server response time** scored 0 on `/en` in production runs
   (root document 610 ms in one run, 2,210 ms for `/ja` in another);
   a single run each, so treat as variance to watch rather than a
   confirmed regression.
6. **Sign-in SEO in CI is expected to be low.** The baseline table
   above was measured against this branch's base, whose
   `robots.txt` allows everything (SEO 92 = only finding 3). CI
   audits the pull-request merge commit, which includes later
   `main` changes that disallow `/*/account/` in `robots.txt` and
   `noindex` the auth flow (#413, #414), so the `is-crawlable` audit
   fails for `/en/account/sign-in` by design (SEO 58 in CI, 66 since
   finding 3 was fixed). That is not a regression and not a local/CI
   discrepancy in this job; the sign-in page should never be indexed,
   so do not gate on its SEO score.
