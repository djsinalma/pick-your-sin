// PICK YOUR SIN logo: "PICK YOUR" over a giant "SIN" that is cut diagonally like the split-screen background,
// left half cyan (option A), right half pink (option B), with a white seam. Audiowide from the kit (SIL OFL).
// Rendered with Playwright (Chromium) to a transparent PNG, then to webp:
//   node scripts/logo.mjs   ->  public/img/pys-logo.webp (needs python3 + Pillow for the webp step)
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let pw;
try { pw = require("playwright"); } catch { pw = require("/opt/node22/lib/node_modules/playwright"); }

const font = readFileSync(new URL("../public/kit/fonts/sa-audiowide.woff2", import.meta.url)).toString("base64");
const W = 1200, H = 560;
const html = `<!doctype html><html><head><style>
@font-face { font-family: AW; src: url(data:font/woff2;base64,${font}) format("woff2"); }
html, body { margin: 0; background: transparent; }
.l { width: ${W}px; height: ${H}px; position: relative; font-family: AW; text-transform: uppercase; display: grid; justify-items: center; align-content: center; }
.top { font-size: 118px; letter-spacing: 0.06em; color: #fff; line-height: 1; transform: skewX(-8deg); paint-order: stroke fill; -webkit-text-stroke: 16px #121212;
  text-shadow: 0 0 26px rgba(255,255,255,0.35); margin-bottom: -18px; z-index: 2; }
.sin { position: relative; font-size: 330px; line-height: 0.95; letter-spacing: 0.02em; transform: skewX(-8deg); }
.sin span { display: block; }
.sin .stroke { color: transparent; -webkit-text-stroke: 26px #121212; }
.sin .fill { position: absolute; inset: 0; background: linear-gradient(96deg, #7ff6ff 0%, #00e0ff 30%, #00b8e6 49.2%, #fff 49.3%, #fff 50.7%, #fc048c 50.8%, #ff4fb2 70%, #c4006c 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent; }
.sin .shine { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(255,255,255,0.75) 0%, rgba(255,255,255,0.05) 42%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.25) 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent; mix-blend-mode: overlay; }
.glow { position: absolute; inset: 0; filter: blur(30px); opacity: 0.75; background: linear-gradient(96deg, #00e0ff 0 50%, #fc048c 50% 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
</style></head><body><div class="l"><div class="top">pick your</div>
<div class="sin"><span class="glow">sin</span><span class="stroke">sin</span><span class="fill">sin</span><span class="shine">sin</span></div></div></body></html>`;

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
