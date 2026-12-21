// PICK YOUR SIN logo: chrome-white blackletter (Grenze Gotisch Black, SIL OFL, scripts/logo/) after Phil's
// "Seven Deadly Sins" reference: "pick your" over a giant "sin" (all lowercase), with the split-screen glow behind it
// (cyan left = option A, pink right = option B).
// Rendered with Playwright (Chromium) to a transparent PNG, then to webp:
//   node scripts/logo.mjs   ->  public/img/pys-logo.webp (needs python3 + Pillow for the webp step)
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let pw;
try { pw = require("playwright"); } catch { pw = require("/opt/node22/lib/node_modules/playwright"); }

const font = readFileSync(new URL("./logo/GrenzeGotisch-Black.ttf", import.meta.url)).toString("base64");
const W = 1200, H = 620;
const chrome = "linear-gradient(180deg, #ffffff 0%, #f4f4f6 30%, #b9bac2 48%, #fdfdfd 56%, #d3d4da 78%, #8e8f98 100%)";
const html = `<!doctype html><html><head><style>
@font-face { font-family: GG; src: url(data:font/ttf;base64,${font}) format("truetype"); font-weight: 900; }
html, body { margin: 0; background: transparent; }
.l { width: ${W}px; height: ${H}px; position: relative; font-family: GG; font-weight: 900; display: grid; justify-items: center; align-content: center; }
.w { position: relative; line-height: 0.9; }
.w span { display: block; }
.top { font-size: 170px; margin-bottom: -10px; z-index: 2; }
.sin { font-size: 360px; }
.stroke { color: transparent; -webkit-text-stroke: 14px #121212; }
.top .stroke { -webkit-text-stroke-width: 10px; }
.fill { position: absolute; inset: 0; background: ${chrome}; -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 0 1px rgba(255,255,255,0.6)); }
.glow { position: absolute; inset: 0; filter: blur(26px); opacity: 0.9; background: linear-gradient(90deg, #00e0ff 0 50%, #fc048c 50% 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent; }
.sin .glow { filter: blur(34px); }
</style></head><body><div class="l">
<div class="w top"><span class="glow">pick your</span><span class="stroke">pick your</span><span class="fill">pick your</span></div>
<div class="w sin"><span class="glow">sin</span><span class="stroke">sin</span><span class="fill">sin</span></div></div></body></html>`;

const browser = await pw.chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
const png = new URL("../public/img/pys-logo.png", import.meta.url).pathname;
await page.screenshot({ path: png, omitBackground: true });
await browser.close();
const webp = png.replace(/\.png$/, ".webp");
execFileSync("python3", ["-c", `from PIL import Image; im=Image.open(${JSON.stringify(png)}); im=im.crop(im.getbbox()); im.save(${JSON.stringify(webp)}, quality=90); im.save(${JSON.stringify(png)})`]);
console.log("wrote", webp);
