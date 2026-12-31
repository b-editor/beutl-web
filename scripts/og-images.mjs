import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, normalize, resolve } from "node:path";
import { build } from "esbuild";
import { availableLanguages } from "../packages/i18n/src/settings.ts";
import { LOGO_SVG } from "../apps/web/src/lib/social-card-logo.ts";

// Makes the default social cards, one per language, from the headline of the landing
// page and its screen of the "shadows" project:
//
//   vp run og-images        (in apps/web)
//
// Run it again after scripts/landing.py in beutl-demos has made new screens, and commit
// the pictures together with src/lib/default-og-images.json, whose URLs change with them.
// It needs Chrome, and the network for the fonts.
const WIDTH = 1200;
const HEIGHT = 630;
/** The text column. The editor comes in from its right edge. */
const COLUMN = 460;
const MARGIN = 56;
/** The editor's scale, and where its left edge would be behind the column. */
const EDITOR_SCALE = 1330 / 1600;
const EDITOR_LEFT = 123;
/** The frame that ui/shadows.webp shows. landing-page.tsx passes it as `stillFrame`. */
const STILL_FRAME = 216;
const JPEG_QUALITY = 86;

const FREE = {
  ja: "無料・オープンソース",
  en: "Free and open source",
  "zh-CN": "免费开源",
  ko: "무료 오픈소스",
  es: "Gratuito y de código abierto",
  de: "Kostenlos und Open Source",
  fr: "Gratuit et open source",
  it: "Gratuito e open source",
  pl: "Darmowy i open source",
  "pt-BR": "Gratuito e de código aberto",
  ru: "Бесплатно, с открытым кодом",
  tr: "Ücretsiz ve açık kaynaklı",
  vi: "Miễn phí và mã nguồn mở",
};
/** The languages whose letters Noto Sans JP does not have. */
const FONTS = {
  ko: "Noto Sans KR",
  pl: "Source Sans 3",
  tr: "Source Sans 3",
  "zh-CN": "Noto Sans SC",
};

const root = resolve(import.meta.dirname, "..");
const web = join(root, "apps/web");
const publicDir = join(web, "public");
const requireWeb = createRequire(join(web, "package.json"));
// Both ship with lighthouse, and pnpm does not hoist them into the app.
const requireLighthouse = createRequire(requireWeb.resolve("lighthouse/package.json"));
const puppeteer = requireLighthouse("puppeteer-core");
const { getChromePath } = requireLighthouse("chrome-launcher");

const layout = JSON.parse(
  await readFile(join(web, "src/components/landing/screen-layout.json"), "utf8"),
).shadows;

// The landing page's own code draws what moves on the screen: the time, the playhead
// and the values.
const track = await build({
  entryPoints: [join(web, "src/components/landing/editor-track.ts")],
  bundle: true,
  format: "iife",
  globalName: "track",
  write: false,
});

/** One sentence per line. "|" is where the landing page breaks the headline. */
const headline = (title) => title.split(/\||(?<=[.。,，])\s*/u).filter(Boolean);

async function page(lang) {
  const landing = JSON.parse(
    await readFile(join(root, `packages/i18n/src/locales/${lang}/landing.json`), "utf8"),
  );
  const family = FONTS[lang] ?? "Noto Sans JP";
  const [x, y, width, height] = layout.picture;
  const box = `position:absolute;left:0;top:0;width:${layout.width}px;height:${layout.height}px`;
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${family.replaceAll(" ", "+")}:wght@400;700&display=block">
<style>
*{margin:0;box-sizing:border-box}
body{position:relative;width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:#000;color:#fff;font-family:"${family}"}
.editor{position:absolute;left:${EDITOR_LEFT}px;top:0;width:${layout.width}px;height:${layout.height}px;transform:scale(${EDITOR_SCALE});transform-origin:0 0;background:#0e0e0f}
.column{position:absolute;inset:0 auto 0 0;width:${COLUMN}px;padding:64px 0 0 ${MARGIN}px;background:#000}
.logo svg{display:block;height:72px;width:auto}
h1{position:absolute;left:${MARGIN}px;top:232px;font-weight:700;line-height:1.35;white-space:nowrap}
p{position:absolute;left:${MARGIN}px;bottom:84px;color:#b9bac0;line-height:1.6;white-space:nowrap}
</style>
<div class="editor">
  <img src="/img/landing/ui/${lang}/shadows.svg" style="${box}">
  <img src="/img/landing/ui/shadows.webp" style="position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${height}px">
  <svg id="overlay" viewBox="0 0 ${layout.width} ${layout.height}" style="${box}"></svg>
</div>
<div class="column"><div class="logo">${LOGO_SVG}</div>
<h1><span>${headline(landing.heroTitle).join("<br>")}</span></h1>
<p><span>${FREE[lang]}<br>Windows / macOS / Linux</span></p></div>
<script src="/track.js"></script>
<script>
window.draw = async () => {
  const track_ = new track.EditorTrack("/img/landing/ui/${lang}/shadows.json", null, document.getElementById("overlay"));
  await track_.load(new AbortController().signal);
  track_.show(${STILL_FRAME});
  await document.fonts.ready;
  // Some languages need more room than the largest size leaves.
  const fit = (element, largest) => {
    const text = element.firstElementChild;
    for (let size = largest; size > 12; size--) {
      element.style.fontSize = size + "px";
      if (text.getBoundingClientRect().width <= ${COLUMN - MARGIN * 1.5}) return size;
    }
    throw new Error("The text does not fit");
  };
  const sizes = [fit(document.querySelector("h1"), 52), fit(document.querySelector("p"), 22)];
  await Promise.all([...document.images].map((image) => image.decode()));
  return sizes;
};
</script></html>`;
}

const TYPES = {
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};
const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  try {
    if (pathname === "/track.js") {
      response.writeHead(200, { "Content-Type": TYPES[".js"] }).end(track.outputFiles[0].contents);
    } else if (pathname.startsWith("/card/")) {
      const html = await page(pathname.slice("/card/".length));
      response.writeHead(200, { "Content-Type": "text/html" }).end(html);
    } else {
      const file = await readFile(join(publicDir, normalize(pathname)));
      response.writeHead(200, { "Content-Type": TYPES[extname(pathname)] }).end(file);
    }
  } catch (error) {
    response.writeHead(error.code === "ENOENT" ? 404 : 500).end(String(error));
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({ executablePath: getChromePath(), headless: true });
try {
  await mkdir(join(publicDir, "img/og"), { recursive: true });
  const urls = {};
  for (const lang of availableLanguages) {
    const tab = await browser.newPage();
    await tab.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 2 });
    await tab.goto(`${origin}/card/${lang}`, { waitUntil: "load" });
    const sizes = await tab.evaluate(() => window.draw());
    const bytes = await tab.screenshot({ type: "jpeg", quality: JPEG_QUALITY });
    await tab.close();
    await writeFile(join(publicDir, `img/og/${lang}.jpg`), bytes);
    const version = createHash("sha256").update(bytes).digest("hex").slice(0, 8);
    urls[lang] = `/img/og/${lang}.jpg?v=${version}`;
    console.log(
      `${lang}: ${(bytes.length / 1000).toFixed(0)} kB, text at ${sizes.join(" and ")} px`,
    );
  }
  await writeFile(
    join(web, "src/lib/default-og-images.json"),
    `${JSON.stringify(urls, null, 2)}\n`,
  );
} finally {
  await browser.close();
  server.close();
}
