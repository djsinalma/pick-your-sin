// PICK YOUR SIN client. Vanilla JS, no build step. All game logic lives on the server;
// this file only renders state and sends player actions.

// Must match src/build.ts. A different server build makes the page reload itself.
const BUILD = "2026-12-27.2";

import * as Fx from "/kit/fx.js?v=2026-12-27.2";
import { h, toast, confetti, qrSvg, keepAwake, toggleFullscreen } from "/kit/kit.js?v=2026-12-27.2";
import * as Stage from "/kit/stage.js?v=2026-12-27.2";
import * as Backdrop from "/kit/backdrop.js?v=2026-12-27.2";
import scene from "/scene.js?v=2026-12-27.2";
// Sin Radio lives on sinlash (one playlist for all the games).
Fx.setRadio("https://sinlash.sinalma-official.workers.dev/audio/radio.json");

const $app = document.getElementById("app");
const params = new URLSearchParams(location.search);
// When embedded in the shop, the theme passes the page URL so invite links point to the shop.
const SHARE_BASE = params.get("share") || location.origin + location.pathname;

let ws = null;
let state = null;
let session = null; // { code, pid, token, name }
let clockOffset = 0;
let screenKey = "";
let retry = 0;
let retryTimer = null;
let wantSocket = false;
let ui = { confettiGame: null };

// ---- helpers ------------------------------------------------------------------
const pad2 = (n) => String(n).padStart(2, "0");
const me = () => state?.players.find((p) => p.id === state.me);
const isHost = () => state && state.hostId === state.me;
const avatar = (p, size) => p.avatar
  ? h("img", { class: `avatar avatar--img${size ? " avatar--" + size : ""}`, src: avSrc(p.avatar), alt: "", "aria-hidden": "true" })
  : h("span", { class: `avatar c${p.color % 8}`, "aria-hidden": "true" }, (p.name || "?")[0].toUpperCase());

// Avatar art URL, versioned so phones never keep showing an old drawing.
function avSrc(id) { return `/img/avatars/${id}.webp?v=${BUILD}`; }
const CROWN_SVG = '<svg viewBox="0 0 24 18" aria-hidden="true"><path d="M2 16 L1 4 L7 9 L12 1 L17 9 L23 4 L22 16Z" fill="#ffd84a" stroke="#121212" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="11" r="1.8" fill="#fc048c"/></svg>';
function crownIcon(cls = "") { const el = h("span", { class: `crown ${cls}` }); el.innerHTML = CROWN_SVG; return el; }
// Devil horns for the Biggest Sinner, a halo for the Saint.
const HORNS_SVG = '<svg viewBox="0 0 32 18" aria-hidden="true"><path d="M3 17 C2 9 4 3 9 1 C8 6 9 10 13 14Z" fill="#fc048c" stroke="#121212" stroke-width="1.6" stroke-linejoin="round"/><path d="M29 17 C30 9 28 3 23 1 C24 6 23 10 19 14Z" fill="#fc048c" stroke="#121212" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const HALO_SVG = '<svg viewBox="0 0 32 14" aria-hidden="true"><ellipse cx="16" cy="7" rx="13" ry="4.5" fill="none" stroke="#121212" stroke-width="5"/><ellipse cx="16" cy="7" rx="13" ry="4.5" fill="none" stroke="#ffd84a" stroke-width="2.6"/></svg>';
function hornsIcon(cls = "") { const el = h("span", { class: `crown horns ${cls}` }); el.innerHTML = HORNS_SVG; return el; }
function haloIcon(cls = "") { const el = h("span", { class: `crown halo ${cls}` }); el.innerHTML = HALO_SVG; return el; }

// Character-select roster (art in /img/avatars, film renders, see scripts/avatars.mjs for ids).
const ROSTER = [
  {
    "id": "sin-alma",
    "name": "Sin Alma",
    "tag": "your idol's favorite dj. born to sin!",
    "crown": "king"
  },
  {
    "id": "fur-fifi",
    "name": "SixSeven",
    "tag": "Arrived Friday, leaves Tuesday",
    "crown": "queen"
  },
  {
    "id": "tracksuit-tobi",
    "name": "Parasexx",
    "tag": "Whistle at every drop",
    "crown": "king"
  },
  {
    "id": "kinky-karo",
    "name": "Kinky K",
    "tag": "Knows every darkroom by name, position and taste.",
    "crown": "queen"
  },
  {
    "id": "latex-lana",
    "name": "Latex Lana",
    "tag": "Dress code is a lifestyle",
    "crown": "queen"
  },
  {
    "id": "afterhours-andy",
    "name": "Afterhours Arti",
    "tag": "Still going, somehow",
    "crown": "king"
  },
  {
    "id": "wodka-willy",
    "name": "Wodka Willy",
    "tag": "Just one more round",
    "crown": "king"
  },
  {
    "id": "hinge-heidi",
    "name": "Hinge Heidi",
    "tag": "Swiping between sets",
    "crown": "queen"
  },
  {
    "id": "poly-pascal",
    "name": "Poly Pascal",
    "tag": "Brought his partner, her partner and their partner",
    "crown": "king"
  },
  {
    "id": "horny-hannah",
    "name": "Ikki",
    "tag": "Either flirting with you or thinking about Giftmord",
    "crown": "queen"
  },
  {
    "id": "sidequest-simon",
    "name": "Sidequest Simon",
    "tag": "Went for a lighter, came back with a band",
    "crown": "king"
  },
  {
    "id": "bonekick",
    "name": "Glitterkick",
    "tag": "Listed in Berlin's Top 10 DJs. By himself, and only himself",
    "crown": "king"
  },
  {
    "id": "acrobatic-anna",
    "name": "Anna",
    "tag": "Best moves, right behind the decks",
    "crown": "queen"
  },
  {
    "id": "paulie",
    "name": "Paulie",
    "tag": "Best gem dealer in town",
    "crown": "king"
  },
  {
    "id": "ursa",
    "name": "Kuma",
    "tag": "Free hugs, all night long",
    "crown": "queen"
  },
  {
    "id": "vesper",
    "name": "Vesper",
    "tag": "Only comes out after dark",
    "crown": "queen"
  }
];



function saveSession() { if (session?.pid && !session.present) localStorage.setItem(LAST_KEY, session.code); if (session) localStorage.setItem("pys:" + session.code, JSON.stringify(session)); localStorage.setItem("pys:name", session?.name || ""); }
function loadSession(code) { try { return JSON.parse(localStorage.getItem("pys:" + code) || "null"); } catch { return null; } }
// The room this browser plays in: a reload, a wrong tap or an app switch lands back in the same round and seat.
const LAST_KEY = "pys:" + "last";
async function resumeLast() {
  renderHome();
  const code = localStorage.getItem(LAST_KEY);
  const prev = code && loadSession(code);
  if (!prev?.pid) return;
  const res = await fetch(`/api/rooms/${code}`).then((r) => r.json()).catch(() => null);
  if (!res) return; // offline: try again next time
  if (!res.exists) { localStorage.removeItem(LAST_KEY); localStorage.removeItem("pys:" + code); return; }
  if (session) return; // started something else in the meantime
  session = prev;
  const u = new URL(location.href); u.searchParams.set("room", code); history.replaceState(null, "", u);
  connect();
  toast(`Welcome back! You're still in room ${code}.`);
}

function send(msg) { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); else toast("Reconnecting…"); }

// ---- connection ---------------------------------------------------------------
function connect() {
  wantSocket = true;
  clearTimeout(retryTimer);
  if (ws && ws.readyState <= 1) { ws.onclose = null; ws.close(); }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/api/rooms/${session.code}/ws`);
  ws.onopen = () => {
    retry = 0;
    ws.send(JSON.stringify(session.present ? { t: "present" } : { t: "join", name: session.name, pid: session.pid, token: session.token }));
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.build && msg.build !== BUILD) {
      // Old page open in a tab: reload once to get the current game.
      const key = "pys:reloaded:" + msg.build;
      if (!sessionStorage.getItem(key)) { sessionStorage.setItem(key, "1"); location.reload(); return; }
    }
    if (msg.t === "welcome" && msg.screen) { /* Presentation Mode: nothing to remember */ }
    else if (msg.t === "welcome") { session.pid = msg.pid; session.token = msg.token; saveSession(); }
    else if (msg.t === "state") {
      clockOffset = msg.serverNow - Date.now();
      const prev = state;
      state = msg;
      if (state.screen) stageOnState(prev, state);
      render(prev);
      fxOnState(prev, state);
    }
    else if (msg.t === "react") stageOnReact(msg);
    else if (msg.t === "error") {
      if (msg.code === "no_room" || msg.code === "full") { leave(); toast(msg.message, 4000); }
      else toast(msg.message);
    } else if (msg.t === "kicked") { leave(); toast("The host removed you from the room."); }
  };
  ws.onclose = (e) => {
    if (!wantSocket || e.code === 4404 || e.code === 4000 || e.code === 4410) return;
    retry++;
    retryTimer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry));
  };
}

function leave() {
  wantSocket = false;
  ws?.close();
  if (session && !session.present) localStorage.removeItem("pys:" + session.code);
  if (session && !session.present && localStorage.getItem(LAST_KEY) === session.code) localStorage.removeItem(LAST_KEY);
  session = null; state = null; screenKey = "";
  Fx.radio(false); Fx.setRole("phone");
  document.body.classList.remove("is-present", "is-present-lobby");
  history.replaceState(null, "", location.pathname + (params.get("share") ? "?share=" + encodeURIComponent(params.get("share")) : ""));
  renderHome();
}

async function joinRoom(code, name) {
  code = code.toUpperCase().replace(/[^A-Z]/g, "");
  if (code.length !== 4) return toast("Room codes have 4 letters.");
  const res = await fetch(`/api/rooms/${code}`).then((r) => r.json()).catch(() => null);
  if (!res?.exists) return toast("Room not found. Check the code.");
  const prev = loadSession(code);
  session = prev && prev.pid ? { ...prev, name: name || prev.name } : { code, name };
  saveSession();
  const u = new URL(location.href); u.searchParams.set("room", code); history.replaceState(null, "", u);
  connect();
}

async function createRoom(name) {
  const res = await fetch("/api/rooms", { method: "POST" }).then((r) => r.json()).catch(() => null);
  if (!res?.code) return toast("Couldn't open a room. Try again.");
  await joinRoom(res.code, name);
}

// ---- timer loop -----------------------------------------------------------------
function tick() {
  requestAnimationFrame(tick);
  frame();
  if (!state?.phaseEndsAt) return;
  const left = Math.max(0, state.phaseEndsAt - (Date.now() + clockOffset));
  const total = tick.total || 1;
  document.querySelectorAll("[data-timer-bar]").forEach((b) => {
    b.style.transform = `scaleX(${Math.min(1, left / total)})`;
    b.classList.toggle("low", left < 10000);
  });
  document.querySelectorAll("[data-secs]").forEach((s) => {
    const n = Math.ceil(left / 1000);
    s.textContent = n;
    s.classList.toggle("low", n <= 10);
  });
  fxTick(Math.ceil(left / 1000));
  if (state.screen) Stage.tense(state.phase === "pick" && left > 0 && left <= 5500);
}
requestAnimationFrame(tick);




// QR code with the invite link: friends scan it with their camera and land on the join screen.
function qrBox(url) {
  if (typeof qrcode !== "function") return null;
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount(), m = 2;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + m} ${y + m}h1v1h-1z`;
  const box = h("figure", { class: "qr", role: "button", tabindex: "0", title: "Show big", onclick: () => qrFull(box.querySelector("svg").outerHTML) });
  box.innerHTML = `<svg viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges" role="img" aria-label="QR code to join room ${state.code}"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#121212"/></svg>`;
  box.append(h("figcaption", { class: "label" }, "scan to join · no typing"));
  return box;
}
function qrFull(svg) {
  const el = h("div", { class: "qr-full", onclick: () => el.remove() },
    h("span", { class: "eyebrow" }, "scan to join"), h("div", { class: "qr-full__code", html: svg }),
    h("span", { class: "code-box__code" }, state.code), h("span", { class: "muted" }, "Tap anywhere to close"));
  document.body.append(el);
}


// ---- Presentation Mode ------------------------------------------------------------------
// A big screen (TV, beamer, laptop on HDMI) that watches a room without playing: room code + QR,
// every question in giant split screen, the reveal and the final. Players keep using their phones.
const TV_SVG = '<svg viewBox="0 0 24 20" aria-hidden="true"><rect x="1.5" y="1.5" width="21" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M7 19h10M12 15v4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M6 6h4M6 9.5h7" stroke="#fc048c" stroke-width="2" stroke-linecap="round"/></svg>';
function tvIcon(cls = "") { const el = h("span", { class: `tv ${cls}` }); el.innerHTML = TV_SVG; return el; }
const presentUrl = (code) => `${location.origin}/?present=${code}${params.get("share") ? "&share=" + encodeURIComponent(params.get("share")) : ""}`;
const joinUrl = () => `${SHARE_BASE}${SHARE_BASE.includes("?") ? "&" : "?"}room=${state.code}`;
const shortUrl = (u) => { try { const x = new URL(u); return (x.host + x.pathname).replace(/\/$/, ""); } catch { return u; } };

// Chip in the phone lobby: open the room on a TV, and see whether a screen is connected.
function presentChip() {
  const on = (state.screens || 0) > 0;
  return h("div", { class: `present-chip ${on ? "is-on" : ""}` },
    tvIcon(),
    h("span", { class: "present-chip__txt" }, h("b", {}, "Presentation Mode"), h("span", { class: "muted" }, on ? " · screen connected" : " · show the game on a TV or beamer")),
    h("a", { class: "btn btn--ghost btn--small", href: presentUrl(state.code), target: "_blank", rel: "noopener" }, on ? "Open again" : "Open"));
}

// Presentation Mode always gets its own tab or window, so this one stays a player.
function openPresent() {
  const share = params.get("share") ? "&share=" + encodeURIComponent(params.get("share")) : "";
  const w = window.open(`${location.origin}/?present${share}`, "_blank");
  if (w) { try { w.opener = null; } catch {} } else toast("Pop-up blocked. Open " + location.host + "/?present in a new tab.", 5000);
}

function renderPresentSetup() {
  $app.replaceChildren();
  document.body.classList.add("is-home");
  const codeIn = h("input", { class: "input input--code", maxlength: 4, placeholder: "CODE", autocapitalize: "characters", autocomplete: "off", value: (params.get("room") || "").toUpperCase() });
  const go = async (code) => {
    code = String(code || "").toUpperCase().replace(/[^A-Z]/g, "");
    if (code.length !== 4) return toast("Room codes have 4 letters.");
    const res = await fetch(`/api/rooms/${code}`).then((r) => r.json()).catch(() => null);
    if (!res?.exists) return toast("Room not found. Check the code.");
    startPresent(code);
  };
  const create = async () => {
    const res = await fetch("/api/rooms", { method: "POST" }).then((r) => r.json()).catch(() => null);
    if (!res?.code) return toast("Couldn't open a room. Try again.");
    startPresent(res.code);
  };
  $app.append(h("section", { class: "screen" },
    h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "eyebrow" }, "presentation mode"), h("button", { class: "link", onclick: () => renderHome() }, "Back")),
    h("div", { class: "logo" }, h("h1", { class: "logo__mark" }, h("img", { src: LOGO(), alt: "PICK YOUR SIN", width: 718, height: 543 }))),
    h("div", { class: "card home-join" },
      h("div", { class: "row" }, tvIcon("tv--lg"), h("p", { style: "margin:0" }, "Put this screen on a TV or beamer. It doesn't play: it shows the room code, every question in giant split screen, who picked what and who has to drink. Everyone plays on their phone.")),
      h("button", { class: "btn", onclick: create }, "Open a new room on this screen"),
      h("div", { class: "divider pixel" }, "or show a room"),
      h("div", { class: "row" }, codeIn, h("button", { class: "btn btn--ghost", style: "width:auto;flex:none", onclick: () => go(codeIn.value) }, "Show")),
      h("p", { class: "muted", style: "font-size:13px;margin:0" }, "Tip: press F for fullscreen. The first player who joins becomes the host and starts the game."),
    ),
  ));
}

function startPresent(code) {
  session = { code, present: true };
  const u = new URL(location.href); u.searchParams.delete("room"); u.searchParams.set("present", code); history.replaceState(null, "", u);
  document.body.classList.add("is-present");
  Fx.setRole("screen");
  keepAwake();
  connect();
}

// Keep the TV from going to sleep while the game runs.
document.addEventListener("visibilitychange", () => { if (session?.present && document.visibilityState === "visible") keepAwake(); });
document.addEventListener("keydown", (e) => { if (session?.present && (e.key === "f" || e.key === "F") && !e.target.closest?.("input,textarea")) toggleFullscreen(); });



// ---- PICK YOUR SIN screens ------------------------------------------------------------------
const byId = (id) => state.players.find((p) => p.id === id);
const nameOf = (id) => byId(id)?.name ?? "someone";
const sipLabel = (n) => `${n} sip${n === 1 ? "" : "s"}`;
const LOGO = () => `/img/pys-logo.webp?v=${BUILD}`;
const game = () => state.game;
const packOf = (key) => state.packs?.find((p) => p.key === key) ?? { key, name: key, color: "#fc048c" };
const now = () => Date.now() + clockOffset;
const pct = (n, of) => (of ? Math.round((n / of) * 100) : 0);

function hud(title = null) {
  const meP = me();
  return h("div", { class: "hud-wrap" },
    h("div", { class: "hud" },
      h("div", { class: "row hud__left" }, h("img", { class: "hud__logo", src: LOGO(), alt: "PICK YOUR SIN" }),
        title ? h("span", { class: "pixel muted hud__title" }, title) : null),
      h("div", { class: "row" },
        isHost() && state.phase !== "lobby" && state.phase !== "final" ? h("button", { class: "btn btn--ghost btn--small", onclick: () => send({ t: "skip" }), title: "Host: skip to the next step" }, "skip >") : null,
        state.phaseEndsAt ? h("span", { class: "secs", "data-secs": "" }, "") : null,
        h("span", { class: "score-chip" }, `${meP?.sins ?? 0} 🍸`),
      ),
    ),
    state.phaseEndsAt ? h("div", { class: "timer" }, h("div", { class: "timer__bar", "data-timer-bar": "" })) : null,
  );
}

function renderHome() {
  $app.replaceChildren();
  setBg(null);
  document.body.classList.add("is-home");
  const name = localStorage.getItem("pys:name") || "";
  const presetCode = (params.get("room") || "").toUpperCase();
  const nameIn = h("input", { class: "input", id: "name", maxlength: 16, placeholder: "Your name", autocomplete: "nickname", value: name, enterkeyhint: "next" });
  const codeIn = h("input", { class: "input input--code", id: "code", maxlength: 4, placeholder: "CODE", autocapitalize: "characters", autocomplete: "off", value: presetCode, inputmode: "text" });
  const getName = () => {
    const n = nameIn.value.trim();
    if (!n) { toast("Pick a name first."); nameIn.focus(); return null; }
    return n;
  };
  $app.append(h("section", { class: "screen" },
    h("div", { class: "logo" },
      h("h1", { class: "logo__mark" }, h("img", { src: LOGO(), alt: "PICK YOUR SIN", width: 718, height: 543 })),
      h("p", { class: "logo__tag" }, "Two choices. ", h("b", {}, "One confession.")),
    ),
    h("div", { class: "card home-join" },
      h("label", { class: "label", for: "name" }, "Your name"),
      nameIn,
      presetCode
        ? h("button", { class: "btn", onclick: () => { const n = getName(); if (n) joinRoom(codeIn.value, n); } }, `Join room ${presetCode}`)
        : h("button", { class: "btn", onclick: () => { const n = getName(); if (n) createRoom(n); } }, "Start a room"),
      h("div", { class: "divider pixel" }, presetCode ? "or other code" : "or join one"),
      h("div", { class: "row" },
        codeIn,
        h("button", { class: "btn btn--ghost", style: "width:auto;flex:none", onclick: () => { const n = getName(); if (n) joinRoom(codeIn.value, n); } }, "Join"),
      ),
    ),
    h("button", { class: "present-line", onclick: openPresent }, tvIcon(), h("span", {}, "On a TV or beamer? ", h("b", {}, "Presentation Mode"))),
    h("p", { class: "foot" }, h("a", { href: "https://sinalma.berlin", target: "_blank", rel: "noopener" }, "a sin alma game · sin in paradise")),
  ));
}

// ---- lobby -----------------------------------------------------------------------------

// Booster-pack motifs, bold-outline icons in the sinlash style (viewBox 0 0 64 64).
const MOTIFS = {
  dirtyminds: `<path d="M30 8 C26 18 20 22 16 30" stroke="#121212" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M30 8 C34 18 40 24 46 30" stroke="#121212" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M30 8 C36 4 44 4 48 8 C42 10 36 10 30 8Z" fill="#3cff9a" stroke="#121212" stroke-width="2.5" stroke-linejoin="round"/><circle cx="16" cy="42" r="13" fill="#e8004f" stroke="#121212" stroke-width="3"/><circle cx="46" cy="42" r="13" fill="#e8004f" stroke="#121212" stroke-width="3"/><path d="M10 37 C12 33 15 32 18 32" stroke="#fff" stroke-width="2.5" fill="none" stroke-linecap="round" opacity="0.85"/><path d="M40 37 C42 33 45 32 48 32" stroke="#fff" stroke-width="2.5" fill="none" stroke-linecap="round" opacity="0.85"/><path d="M56 10 l2 -5 l2 5 l5 2 l-5 2 l-2 5 l-2 -5 l-5 -2z" fill="#fff"/>`,
  partyanimals: `<path d="M8 12 H56 L32 38Z" fill="#00e0ff" stroke="#121212" stroke-width="3" stroke-linejoin="round"/><path d="M14 18 H50" stroke="#fff" stroke-width="2" opacity="0.6"/><path d="M32 38 V56 M20 58 H44" stroke="#121212" stroke-width="3.5" stroke-linecap="round"/><circle cx="44" cy="12" r="7" fill="#c6ff3d" stroke="#121212" stroke-width="2.5"/><path d="M40 8 L48 16" stroke="#121212" stroke-width="1.5"/><path d="M22 4 L30 22" stroke="#fc048c" stroke-width="3" stroke-linecap="round"/><circle cx="24" cy="24" r="4" fill="#fc048c" stroke="#121212" stroke-width="2"/>`,
  lovelust: `<path d="M32 58 C14 44 4 34 4 22 C4 13 11 6 19 6 C25 6 29 9 32 14 C35 9 39 6 45 6 C53 6 60 13 60 22 C60 34 50 44 32 58Z" fill="#fc048c" stroke="#121212" stroke-width="3" stroke-linejoin="round"/><path d="M12 18 C13 13 17 11 21 11" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" opacity="0.8"/><path d="M4 50 L60 14" stroke="#121212" stroke-width="3.5" stroke-linecap="round"/><path d="M60 14 L50 14 M60 14 L58 24" stroke="#121212" stroke-width="3.5" stroke-linecap="round"/><path d="M4 50 L2 44 M4 50 L10 52" stroke="#ffd84a" stroke-width="3" stroke-linecap="round"/>`,
  purechaos: `<path d="M36 2 L12 36 H28 L22 62 L52 24 H34 L42 2Z" fill="#ffd84a" stroke="#121212" stroke-width="3" stroke-linejoin="round"/><path d="M34 8 L18 32" stroke="#fff" stroke-width="2.5" stroke-linecap="round" opacity="0.8"/><circle cx="10" cy="12" r="4" fill="#fc048c" stroke="#121212" stroke-width="2"/><circle cx="54" cy="52" r="5" fill="#00e0ff" stroke="#121212" stroke-width="2"/><path d="M52 6 l2 -4 l2 4 l4 2 l-4 2 l-2 4 l-2 -4 l-4 -2z" fill="#fff"/>`,
  friendship: `<rect x="4" y="18" width="34" height="24" rx="12" fill="none" stroke="#121212" stroke-width="9"/><rect x="4" y="18" width="34" height="24" rx="12" fill="none" stroke="#fc048c" stroke-width="5"/><rect x="26" y="22" width="34" height="24" rx="12" fill="none" stroke="#121212" stroke-width="9"/><rect x="26" y="22" width="34" height="24" rx="12" fill="none" stroke="#00e0ff" stroke-width="5"/><path d="M30 18 V24" stroke="#121212" stroke-width="9"/><path d="M30 18 V24" stroke="#fc048c" stroke-width="5"/><path d="M50 6 l2 -4 l2 4 l4 2 l-4 2 l-2 4 l-2 -4 l-4 -2z" fill="#ffd84a"/>`,
  custom: `<path d="M32 4 L40 24 L60 26 L44 40 L50 60 L32 48 L14 60 L20 40 L4 26 L24 24Z" fill="#ffd84a" stroke="#121212" stroke-width="3" stroke-linejoin="round"/>`,
};
// Keep the pack row's scroll position across re-renders.
function keepScroll(el) {
  requestAnimationFrame(() => { el.scrollLeft = ui.packScroll ?? 0; });
  el.addEventListener("scroll", () => { ui.packScroll = el.scrollLeft; }, { passive: true });
  return el;
}
function packCard(p, { on, host, count, onclick }) {
  return h("button", { class: `pack ${on ? "is-on" : ""}`, style: `--c1:${p.color}`, type: "button", "aria-pressed": String(on), "aria-label": `${p.name} booster pack`, onclick },
    h("span", { class: "pack__body" },
      h("img", { class: "pack__logo", src: LOGO(), alt: "" }),
      h("span", { class: "pack__art", html: `<svg viewBox="0 0 64 64" aria-hidden="true">${MOTIFS[p.key] ?? MOTIFS.custom}</svg>` }),
      h("span", { class: "pack__name" }, p.name),
      h("span", { class: "pack__count" }, count)),
    h("span", { class: "pack__shine", "aria-hidden": "true" }),
    on && host ? h("span", { class: "pack__check", "aria-hidden": "true" }, "✓") : null);
}

function setupCard() {
  const host = isHost();
  const st = state.setup;
  const all = state.packs.map((p) => p.key);
  const on = (k) => !st.packs || st.packs.includes(k);
  const togglePack = (k) => {
    const cur = st.packs ?? all;
    const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
    if (!next.length) return toast("Keep at least one booster pack.");
    send({ t: "setup", packs: next.length >= all.length && all.every((x) => next.includes(x)) ? null : next });
  };
  const seg = (opts, cur, key) => h("div", { class: "seg", role: "radiogroup" }, opts.map(([v, label]) =>
    h("button", { class: `seg__b ${String(cur) === String(v) ? "is-on" : ""}`, role: "radio", "aria-checked": String(String(cur) === String(v)), disabled: !host, onclick: () => send({ t: "setup", [key]: v }) }, label)));
  return h("div", { class: "card" },
    h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "eyebrow" }, "booster packs"), host ? null : h("span", { class: "label muted" }, "host picks")),
    keepScroll(h("div", { class: "packs" }, state.packs.map((p) =>
      packCard(p, { on: on(p.key), host, count: `${p.count ?? 0} questions`,
        onclick: () => { ui.infoPack = p.key; if (host) togglePack(p.key); else { screenKey = ""; render(); } } })))),
    (() => { const sp = ui.infoPack && state.packs.find((p) => p.key === ui.infoPack); return sp ? h("div", { class: "deckinfo", style: `--pc:${sp.color}` }, h("p", { class: "deckinfo__name" }, sp.name), h("p", { class: "muted" }, sp.blurb)) : null; })(),
    h("p", { class: "muted", style: "font-size:13px;margin:0" }, host ? "Tap packs to pick your poison. All lit = every pack." : "The host picks the packs. Tap one to see what's inside."),
    h("div", { class: "setup-row" }, h("span", { class: "label" }, "Questions"), seg((st.counts ?? [8, 12, 16, 20]).map((n) => [n, String(n)]), st.count, "count")),
  );
}

function rulesCard() {
  const sp = state.sips ?? { minority: 1, lone: 2, split: 1, chicken: 1 };
  return h("div", { class: "card" },
    h("span", { class: "label" }, "The rules"),
    h("ol", { class: "steps" },
      h("li", {}, h("span", { class: "pixel" }, "01"), h("span", {}, "Everyone gets the same question: would you rather A or B?")),
      h("li", {}, h("span", { class: "pixel" }, "02"), h("span", {}, "Pick in secret. One tap, no take-backs. Nobody sees anything until everyone's in.")),
      h("li", {}, h("span", { class: "pixel" }, "03"), h("span", {}, "Reveal: the smaller side drinks. Alone on your side? Drink double and confess why.")),
      h("li", {}, h("span", { class: "pixel" }, "04"), h("span", {}, "A perfect 50/50 split: everyone drinks. No pick in time: chicken, you drink too."))),
    h("p", { class: "muted", style: "font-size:13px" }, `Sips: smaller side ${sp.minority}, alone ${sp.lone}, split ${sp.split}, chicken ${sp.chicken}. Not drinking? Water counts.`),
  );
}

function renderLobby() {
  const host = isHost();
  const players = state.players;
  const enough = players.filter((p) => p.connected).length >= 2;
  const shareUrl = joinUrl();
  const share = async () => {
    const data = { title: "PICK YOUR SIN", text: `Join my PICK YOUR SIN room ${state.code}. Two choices. One confession.`, url: shareUrl };
    try {
      if (navigator.share) await navigator.share(data);
      else { await navigator.clipboard.writeText(shareUrl); toast("Invite link copied."); }
    } catch { /* cancelled */ }
  };
  const mine = me();
  const pick = ROSTER.find((a) => a.id === mine?.avatar) || ROSTER[0];
  return h("section", { class: "screen" },
    h("div", { class: "row", style: "justify-content:space-between" },
      h("span", { class: "eyebrow" }, state.gameNo ? "back for more" : "the waiting room"),
      h("button", { class: "link", onclick: () => leave() }, "Leave"),
    ),
    h("div", { class: "code-box" },
      h("span", { class: "label" }, "Room code"),
      h("span", { class: "code-box__code" }, state.code),
      qrBox(shareUrl),
      h("button", { class: "btn btn--ghost btn--small", onclick: share }, "Invite friends"),
    ),
    presentChip(),
    h("div", { class: "card select" },
      h("span", { class: "eyebrow" }, "Choose your sinner"),
      h("div", { class: "select__hero" },
        h("img", { class: "select__big", src: avSrc(pick.id), alt: pick.name }),
        h("div", {}, h("p", { class: "select__name" }, pick.name), h("p", { class: "muted" }, pick.tag), h("p", { class: "pixel select__you" }, `played by ${mine?.name ?? ""}`))),
      h("div", { class: "select__grid" }, ROSTER.map((a) => {
        const others = players.filter((p) => p.avatar === a.id && p.id !== state.me);
        return h("button", { class: `select__opt ${a.id === pick.id ? "is-on" : ""}`, "aria-label": a.name, "aria-pressed": String(a.id === pick.id), onclick: () => { Fx.fx("select"); send({ t: "avatar", id: a.id }); } },
          h("img", { src: avSrc(a.id), alt: "" }),
          others.length ? h("span", { class: "select__taken" }, others.map((o) => o.name[0].toUpperCase()).join("")) : null);
      })),
    ),
    h("div", { class: "card" },
      h("div", { class: "row", style: "justify-content:space-between" },
        h("span", { class: "label" }, `Sinners · ${players.length}/12`),
        h("span", { class: "label" }, enough ? "ready" : "need 2+")),
      h("ul", { class: "players" }, players.map((p) =>
        h("li", { class: `player ${p.connected ? "" : "off"}` },
          avatar(p),
          h("span", { class: "player__name" }, p.name),
          p.bot ? h("span", { class: "player__tag player__tag--bot" }, "bot") : p.id === state.hostId ? h("span", { class: "player__tag" }, "host") : p.id === state.me ? h("span", { class: "player__tag" }, "you") : null,
          host && p.id !== state.me ? h("button", { class: "player__x", "aria-label": `Remove ${p.name}`, onclick: () => send({ t: "kick", pid: p.id }) }, "×") : null,
        ))),
      host && players.length < 12 ? h("button", { class: "btn btn--ghost btn--small addbot", onclick: () => { Fx.fx("select"); send({ t: "bot_add" }); } }, "+ Add a bot") : null,
      host ? h("p", { class: "muted", style: "font-size:12px;margin:0" }, "Bots have their own taste and pick in a few seconds. Not enough friends? Fill the room.") : null,
    ),
    setupCard(),
    rulesCard(),
    h("div", { class: "sticky-cta" },
      host
        ? h("button", { class: "btn", disabled: !enough, onclick: () => send({ t: "start" }) }, enough ? "Let the sinning begin" : "Waiting for sinners")
        : h("p", { class: "pixel center muted", style: "text-align:center" }, "Waiting for the host to start…"),
    ),
  );
}

// ---- pick ---------------------------------------------------------------------------------
// The question as two halves: A (cyan) and B (pink) with an OR in the middle. Phones tap, the TV shows it huge.
function optionEl(side, text, { onTap = null, chosen = null, people = null, share = null, tv = false, drinks = false } = {}) {
  const cls = `opt opt--${side} ${chosen === side ? "is-chosen" : chosen && onTap ? "is-dim" : ""} ${drinks ? "is-drink" : ""} ${tv ? "opt--tv" : ""}`;
  return h(onTap ? "button" : "div", { class: cls, type: onTap ? "button" : null, "aria-pressed": onTap ? String(chosen === side) : null, onclick: onTap },
    h("span", { class: "opt__tag" }, side.toUpperCase()),
    h("span", { class: "opt__t" }, text),
    share != null ? h("span", { class: "opt__pct" }, `${share}%`) : null,
    people ? h("span", { class: "opt__who" }, people.map((p, i) => h("span", { class: `opt__av ${p.id === state.me ? "is-me" : ""}`, style: `--d:${0.25 + i * 0.09}s` }, h("img", { src: avSrc(p.avatar), alt: "" }), h("b", {}, p.name)))) : null,
    chosen === side && onTap ? h("span", { class: "opt__lock pixel" }, "locked") : null,
    drinks ? h("span", { class: "opt__lock opt__drink pixel" }, "🍸 drinks") : null);
}
function qHead({ tv = false } = {}) {
  const g = game();
  const pk = packOf(g.q.pack);
  return h("div", { class: `qhead ${tv ? "qhead--tv" : ""}`, style: `--pc:${pk.color}` },
    h("span", { class: "qhead__pack" }, pk.name),
    tv ? null : h("span", { class: "pixel muted" }, `${g.i + 1}/${g.n}`),
    h("h2", { class: "qhead__q" }, "Would you rather…"));
}
function pickedStrip({ tv = false } = {}) {
  const ppl = state.players.filter((p) => p.connected);
  const left = ppl.filter((p) => !p.picked).length;
  return h("div", { class: `strip ${tv ? "strip--tv" : ""}`, "data-dyn": "strip" },
    h("div", { class: "strip__avs" }, ppl.map((p) => h("span", { class: `strip__av ${p.picked ? "is-in" : ""}`, title: p.name }, h("img", { src: avSrc(p.avatar), alt: p.name }), p.picked ? h("i", {}, "✓") : null))),
    h("span", { class: "pixel muted strip__txt" }, left ? `waiting for ${left}…` : "everyone's in"));
}
function renderPick() {
  const g = game();
  const mine = state.mine;
  const pickIt = (side) => {
    if (state.mine || state.phase !== "pick") return;
    state.mine = side; // instant feedback, the server confirms
    send({ t: "pick", q: g.i, side });
    Fx.fx("lock");
    screenKey = ""; render();
  };
  const watching = !me();
  return h("section", { class: "screen screen--pick" }, hud(`question ${g.i + 1}/${g.n}`),
    qHead(),
    h("div", { class: `duel ${mine ? "is-locked" : ""}` },
      optionEl("a", g.q.a, { onTap: watching ? null : () => pickIt("a"), chosen: mine }),
      h("span", { class: "duel__or", "aria-hidden": "true" }, "or"),
      optionEl("b", g.q.b, { onTap: watching ? null : () => pickIt("b"), chosen: mine })),
    h("p", { class: "muted center hint" }, mine ? "Locked in. No take-backs." : "One tap. Secret until everyone's in."),
    pickedStrip());
}
function updatePick() {
  const el = $app.querySelector('[data-dyn="strip"]');
  if (el) el.replaceWith(pickedStrip({ tv: !!state.screen }));
}

function frame() {}

// ---- reveal ------------------------------------------------------------------------------
function lastResult() { const g = game(); return g.results[g.results.length - 1]; }
const people = (ids) => ids.map(byId).filter(Boolean);

// Running agreement between every pair over the revealed questions.
function pairStats() {
  const out = [];
  const res = game()?.results ?? [];
  const ids = state.players.map((p) => p.id);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    let shared = 0, same = 0;
    for (const r of res) {
      const sx = r.a.includes(ids[i]) ? "a" : r.b.includes(ids[i]) ? "b" : null;
      const sy = r.a.includes(ids[j]) ? "a" : r.b.includes(ids[j]) ? "b" : null;
      if (!sx || !sy) continue;
      shared++; if (sx === sy) same++;
    }
    if (shared) out.push({ x: ids[i], y: ids[j], shared, same, pct: pct(same, shared) });
  }
  return out;
}
function bestPairs(min = 3) {
  const ps = pairStats().filter((p) => p.shared >= min);
  if (!ps.length) return { soul: null, nemesis: null };
  const top = Math.max(...ps.map((p) => p.pct)), low = Math.min(...ps.map((p) => p.pct));
  const pickOne = (v) => ps.filter((p) => p.pct === v).sort((a, b) => b.shared - a.shared)[0];
  return { soul: top >= 50 ? pickOne(top) : null, nemesis: low <= 50 && low < top ? pickOne(low) : null };
}
function myMatch() {
  const ps = pairStats().filter((p) => (p.x === state.me || p.y === state.me) && p.shared >= 2);
  if (!ps.length) return null;
  const best = ps.sort((a, b) => b.pct - a.pct || b.shared - a.shared)[0];
  return { other: best.x === state.me ? best.y : best.x, pct: best.pct };
}

function verdict(r, { tv = false } = {}) {
  const sp = state.sips ?? {};
  const names = (ids) => ids.map(nameOf).join(", ");
  const small = r.a.length < r.b.length ? "a" : "b";
  let eyebrow = "", title = "", line = "", cls = "";
  if (r.kind === "unanimous") { cls = "is-hive"; eyebrow = "hive mind"; title = `Everyone picked ${r.a.length ? "A" : "B"}.`; line = "Total agreement. Nobody drinks (this time)."; }
  else if (r.kind === "split") { cls = "is-split"; eyebrow = "the room is split"; title = "Perfect 50/50."; line = `Everyone drinks ${sipLabel(sp.split ?? 1)}.`; }
  else if (r.kind === "lone") { cls = "is-lone"; eyebrow = "confession time"; title = `${nameOf(r.lone)} stands alone on ${small.toUpperCase()}.`; line = `Drink ${sipLabel(sp.lone ?? 2)} and tell the room why.`; }
  else if (r.kind === "minority") { cls = "is-minor"; eyebrow = "outnumbered"; title = `Team ${small.toUpperCase()} loses.`; line = `${names(r[small])} drink${r[small].length === 1 ? "s" : ""} ${sipLabel(sp.minority ?? 1)}.`; }
  else { eyebrow = "silence"; title = "Nobody picked."; line = ""; }
  return h("div", { class: `verdict2 ${cls} ${tv ? "verdict2--tv" : ""}` },
    h("span", { class: "eyebrow" }, eyebrow),
    h("b", { class: "verdict2__title" }, title),
    line ? h("span", { class: "verdict2__line" }, line) : null,
    r.none.length ? h("span", { class: "verdict2__chicken" }, `🐔 ${names(r.none)}: no pick, drink ${sipLabel(sp.chicken ?? 1)}.`) : null);
}
function revealDuel(r, { tv = false } = {}) {
  const total = r.a.length + r.b.length;
  // The bigger side glows, the side that drinks gets a tag (both on a 50/50 split).
  const win = r.kind === "minority" || r.kind === "lone" ? (r.a.length > r.b.length ? "a" : "b") : null;
  const drinks = (s) => r.kind === "split" || (win && s !== win);
  return h("div", { class: `duel duel--reveal ${tv ? "duel--tv" : ""}` },
    optionEl("a", r.q.a, { people: people(r.a), share: pct(r.a.length, total), tv, chosen: win, drinks: drinks("a") }),
    h("span", { class: "duel__or", "aria-hidden": "true" }, "or"),
    optionEl("b", r.q.b, { people: people(r.b), share: pct(r.b.length, total), tv, chosen: win, drinks: drinks("b") }));
}
function standings({ tv = false, title = "sin meter" } = {}) {
  const sorted = [...state.players].filter((p) => p.sins || p.odd || p.herd || p.connected).sort((a, b) => b.sins - a.sins || b.odd - a.odd);
  const top = Math.max(1, ...sorted.map((p) => p.sins));
  return h("div", { class: `card meter ${tv ? "pmeter" : ""}` },
    h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: tv ? "pres__h" : "label" }, title), h("span", { class: "label muted" }, "🍸 · odd one out")),
    h("ol", { class: "meter__list" }, sorted.map((x) => h("li", { class: x.id === state.me ? "me" : "" },
      h("img", { class: "avatar avatar--img", src: avSrc(x.avatar), alt: "" }), h("span", { class: "meter__name" }, x.name),
      h("span", { class: "meter__bar" }, h("span", { style: `width:${Math.round((x.sins / top) * 100)}%` })),
      h("span", { class: "meter__n" }, `${x.sins}🍸 · ${x.odd}×`)))));
}
function renderReveal() {
  const g = game();
  const r = lastResult();
  const my = r.sips[state.me] ?? 0;
  const side = r.a.includes(state.me) ? "a" : r.b.includes(state.me) ? "b" : null;
  const mates = side ? r[side].filter((id) => id !== state.me) : [];
  const match = myMatch();
  return h("section", { class: "screen" }, hud(`reveal ${g.i + 1}/${g.n}`),
    qHead(),
    revealDuel(r),
    verdict(r),
    me() ? h("div", { class: `card mine ${my ? "mine--drink" : ""}` },
      h("b", {}, !side ? `You chickened out. Drink ${sipLabel(my)}.` : my ? `You drink ${sipLabel(my)}.` : "You're safe this round."),
      h("span", { class: "muted" }, side ? (mates.length ? ` Same as ${mates.map(nameOf).join(", ")}.` : " Nobody picked with you.") : ""),
      match ? h("p", { class: "mine__match pixel" }, `your soulmate so far: ${nameOf(match.other)} · ${match.pct}%`) : null) : null,
    standings(),
  );
}

// ---- final -------------------------------------------------------------------------------
function awards() {
  const ps = state.players.filter((p) => p.sins || p.odd || p.herd || p.chicken);
  const best = (f) => { const m = Math.max(0, ...ps.map(f)); return m > 0 ? { who: ps.filter((p) => f(p) === m), n: m } : null; };
  const { soul, nemesis } = bestPairs(Math.min(3, game()?.results.length ?? 3));
  return {
    sheep: best((p) => p.odd),
    hive: best((p) => p.herd),
    thirst: best((p) => p.sins),
    chicken: best((p) => p.chicken),
    soul: soul ? { who: people([soul.x, soul.y]), n: soul.pct } : null,
    nemesis: nemesis ? { who: people([nemesis.x, nemesis.y]), n: nemesis.pct } : null,
  };
}
function awardCard(a, title, line) {
  if (!a) return null;
  return h("div", { class: "card saint" },
    h("div", { class: "row" }, h("span", { class: "podium__avatars" }, a.who.map((w) => h("span", { class: "av-wrap" }, avatar(w)))),
      h("div", {}, h("span", { class: "eyebrow" }, title), h("p", { style: "margin:4px 0 0;font-weight:700" }, a.who.map((w) => w.name).join(" & ")), h("p", { class: "muted", style: "margin:2px 0 0;font-size:13px" }, line(a.n)))));
}
function champBlock({ tv = false } = {}) {
  const a = awards();
  const c = a.sheep?.who ?? a.thirst?.who ?? [];
  return h("div", { class: `podium ${tv ? "pres__main" : ""}` },
    h("span", { class: "podium__crown" }, c.length ? (a.sheep ? "black sheep of the night" : "thirstiest of the night") : "game over"),
    c.length ? h("div", { class: "podium__avatars" }, c.map((w) => h("span", { class: `av-wrap ${tv ? "pres__hero" : ""}` }, tv ? h("img", { src: avSrc(w.avatar), alt: "" }) : avatar(w, "xl"), hornsIcon("crown--xl")))) : null,
    c.length ? h("h2", { class: `podium__name ${tv ? "pres__title" : ""}` }, c.map((w) => w.name).join(" & ")) : null,
    h("p", { class: "pixel muted" }, c.length && a.sheep ? `odd one out ${a.sheep.n}× · sin in paradise` : "sin in paradise"));
}
function renderFinal() {
  const a = awards();
  if (ui.confettiGame !== state.gameNo) { ui.confettiGame = state.gameNo; setTimeout(confetti, 200); }
  return h("section", { class: "screen" },
    champBlock(),
    awardCard(a.soul, "soulmates", (n) => `Picked the same side ${n}% of the time.`),
    awardCard(a.nemesis, "nemesis", (n) => `Agreed only ${n}% of the time.`),
    awardCard(a.hive, "hive mind", (n) => `With the crowd ${n}×.`),
    awardCard(a.thirst, "thirstiest", (n) => `${sipLabel(n)} this game.`),
    awardCard(a.chicken, "chicken", (n) => `Didn't dare to pick ${n}×.`),
    standings({ title: "final sin meter" }),
    h("div", { class: "sticky-cta", style: "display:grid;gap:10px" },
      isHost() ? h("button", { class: "btn", onclick: () => send({ t: "again" }) }, "Play again") : h("p", { class: "pixel muted", style: "text-align:center" }, "The host can start a rematch"),
      h("button", { class: "btn btn--ghost", onclick: () => leave() }, "Leave room"),
    ),
  );
}

// ---- Presentation Mode screens -------------------------------------------------------------------
const pAv = (p) => h("img", { src: avSrc(p.avatar), alt: "" });
function pBar() {
  const g = state.game;
  const label = state.phase === "pick" ? `question ${g.i + 1}/${g.n}` : state.phase === "reveal" ? `reveal ${g.i + 1}/${g.n}` : "";
  return h("header", { class: "pres__bar" },
    h("img", { class: "pres__logo", src: LOGO(), alt: "PICK YOUR SIN" }),
    label ? h("span", { class: "pres__round" }, label) : h("span"),
    h("span", { class: "grow" }),
    state.phaseEndsAt && state.phase !== "lobby" && state.phase !== "final" ? h("span", { class: "pres__secs secs", "data-secs": "" }, "") : null,
    state.phase !== "lobby" ? h("span", { class: "pres__code" }, h("span", { class: "muted" }, shortUrl(SHARE_BASE) + " · "), h("b", {}, state.code)) : null,
    h("button", { class: "pres__fs", onclick: toggleFullscreen, title: "Fullscreen (F)", "aria-label": "Fullscreen" }, "⛶"),
  );
}
function pFrame(phase, ...stage) {
  return h("section", { class: `pres pres--${phase}` },
    pBar(),
    h("main", { class: "pres__stage" }, ...stage),
    state.phaseEndsAt && phase !== "lobby" ? h("div", { class: "timer pres__timer" }, h("div", { class: "timer__bar", "data-timer-bar": "" })) : null,
  );
}
function packLine() {
  const st = state.setup;
  return st.packs ? st.packs.map(packOf).map((p) => p.name).join(" · ") : "all booster packs";
}
function pLobby() {
  const players = state.players.filter((p) => p.connected);
  const host = byId(state.hostId);
  const qr = h("div", { class: "pres__qr" }); qr.innerHTML = qrSvg(joinUrl());
  const st = state.setup;
  return pFrame("lobby",
    h("div", { class: "pres__join" },
      h("span", { class: "eyebrow" }, "scan to join"),
      qr,
      h("span", { class: "pres__or muted" }, "or go to ", h("b", {}, shortUrl(SHARE_BASE)), " and enter"),
      h("span", { class: "pres__bigcode" }, state.code),
    ),
    h("div", { class: "pres__side" },
      h("div", { class: "row", style: "justify-content:space-between" },
        h("span", { class: "pres__h" }, state.gameNo ? "back for more" : "the sinners"),
        h("span", { class: "pres__count" }, `${players.length}/12`)),
      players.length
        ? h("div", { class: "pgrid" }, players.map((p) => h("div", { class: "pgrid__slot" }, pAv(p), h("span", {}, p.id === state.hostId ? "★ " : "", p.name))))
        : h("p", { class: "pres__empty muted" }, "Nobody here yet. Grab your phone and scan the code."),
      h("div", { class: "pres__info" },
        h("p", {}, players.length < 2 ? "Need 1 more to start (2 to 12 players)." : host ? `${host.name} starts the game on their phone.` : "Ready when you are."),
        h("p", { class: "muted" }, `${st.count} questions · ${packLine()}`),
      ),
    ),
  );
}
function pPick() {
  const g = game();
  return pFrame("pick",
    h("div", { class: "pres__center ppick" },
      qHead({ tv: true }),
      h("div", { class: "duel duel--tv" },
        optionEl("a", g.q.a, { tv: true }),
        h("span", { class: "duel__or", "aria-hidden": "true" }, "or"),
        optionEl("b", g.q.b, { tv: true })),
      pickedStrip({ tv: true })));
}
function pReveal() {
  const r = lastResult();
  const { soul } = bestPairs(3);
  return pFrame("reveal",
    h("div", { class: "pres__center ppick" },
      qHead({ tv: true }),
      revealDuel(r, { tv: true }),
      h("div", { class: "row preveal__foot" }, verdict(r, { tv: true }),
        soul ? h("div", { class: "card pmatch" }, h("span", { class: "eyebrow" }, "soulmates so far"), h("span", { class: "podium__avatars" }, people([soul.x, soul.y]).map(pAv)), h("b", {}, `${nameOf(soul.x)} & ${nameOf(soul.y)} · ${soul.pct}%`)) : null)));
}
function pFinal() {
  const reel = stageReel();
  if (reel) return reel;
  const a = awards();
  if (ui.confettiGame !== state.gameNo) { ui.confettiGame = state.gameNo; setTimeout(confetti, 200); }
  const mini = (x, title, line) => x ? h("div", { class: "card saint pres__saint kmini" }, h("div", { class: "row" },
    h("span", { class: "podium__avatars" }, x.who.map((w) => h("span", { class: "av-wrap" }, pAv(w)))),
    h("div", {}, h("span", { class: "eyebrow" }, title), h("p", { class: "law__text" }, x.who.map((w) => w.name).join(" & ")), h("p", { class: "muted" }, line(x.n))))) : null;
  return pFrame("final",
    h("div", { class: "pres__cols" },
      h("div", { class: "pres__main" }, champBlock({ tv: true }),
        h("div", { class: "row", style: "gap:18px;justify-content:center;flex-wrap:wrap" },
          mini(a.soul, "soulmates", (n) => `${n}% the same`),
          mini(a.nemesis, "nemesis", (n) => `only ${n}% the same`),
          mini(a.thirst, "thirstiest", (n) => sipLabel(n)))),
      h("div", { class: "pres__aside" }, standings({ tv: true, title: "final sin meter" }), h("p", { class: "muted" }, "The host can start a rematch from their phone."))));
}
function presentKey(s) {
  const ppl = JSON.stringify(s.players.map((x) => [x.id, x.connected, x.name, x.avatar, x.sins]));
  if (s.phase === "pick") return `P:pick:${s.gameNo}:${s.game.i}:${s.players.filter((p) => p.connected).length}`;
  return `P:${s.phase}:${s.gameNo}:${s.game?.i ?? ""}:${ppl + JSON.stringify(s.setup)}:${s.hostId}`;
}
function renderPresent(prev) {
  const key = presentKey(state);
  if (key === screenKey) { if (state.phase === "pick") updatePick(); return; }
  const samePhase = screenKey.split(":").slice(0, 4).join(":") === key.split(":").slice(0, 4).join(":");
  screenKey = key;
  document.body.classList.remove("is-home");
  document.body.classList.add("is-present");
  document.body.classList.toggle("is-present-lobby", state.phase === "lobby");
  tick.total = state.phaseEndsAt ? Math.max(1, state.phaseEndsAt - now()) : 1;
  const view = { lobby: pLobby, pick: pPick, reveal: pReveal, final: pFinal }[state.phase];
  const el = view();
  if (samePhase) el.classList.add("no-anim");
  if (!samePhase) stageCut(el);
  $app.replaceChildren(el);
  el.start?.();
}

// ---- sound + haptics ---------------------------------------------------------------------
// The big screen carries Sin Radio and the public moments. Phones buzz for their own moments.
const fxMem = { tick: "", hurry: "" };
function fxOnState(prev, s) {
  Fx.radio(true);
  const ph = s.phase, was = prev?.phase;
  const sameQ = prev?.gameNo === s.gameNo && prev?.game?.i === s.game?.i;
  if (s.screen) {
    const on = (l) => (l || []).filter((p) => p.connected).length;
    if (prev && ph === "lobby" && was === "lobby") {
      if (on(s.players) > on(prev.players)) Fx.sfx("join");
      else if (on(s.players) < on(prev.players)) Fx.sfx("leave");
    }
    if (ph === "pick" && (was !== "pick" || !sameQ)) Fx.sfx("whoosh");
    if (ph === "pick" && was === "pick" && sameQ) {
      const n = (l) => l.filter((p) => p.picked).length;
      if (n(s.players) > n(prev.players)) Fx.sfx("lock");
    }
    if (ph === "reveal" && was !== "reveal") {
      const r = s.game.results[s.game.results.length - 1];
      Fx.sfx("impact");
      if (r?.kind === "lone") setTimeout(() => Fx.sfx("confess"), 800);
      else if (r?.kind === "unanimous") setTimeout(() => Fx.sfx("crown"), 800);
      else if (r && Object.keys(r.sips).length) setTimeout(() => Fx.sfx("wrong"), 800);
    }
    if (ph === "final" && was !== "final") { Fx.drop(); Fx.sfx("win", 0.9); }
    return;
  }
  const meP = s.players.find((p) => p.id === s.me);
  if (!meP) return;
  if (ph === "pick" && (was !== "pick" || !sameQ)) Fx.haptic("select");
  if (ph === "reveal" && was !== "reveal") {
    const r = s.game.results[s.game.results.length - 1];
    const mine = r?.sips?.[s.me] ?? 0;
    setTimeout(() => Fx.fx(r?.lone === s.me ? "confess" : mine ? "shot" : "reveal"), 500);
  }
  if (ph === "final" && was !== "final") setTimeout(() => Fx.fx("reveal"), 400);
}
// Countdown: the big screen ticks through the last 5 seconds of a pick; a phone buzzes once at 5 if it hasn't picked.
function fxTick(n) {
  if (!state || !state.phaseEndsAt || state.phase !== "pick") return;
  const key = `${state.gameNo}:${state.game?.i}`;
  if (state.screen) {
    if (n >= 1 && n <= 5 && fxMem.tick !== key + ":" + n) { fxMem.tick = key + ":" + n; Fx.sfx(n === 1 ? "tickLast" : "tick"); }
    return;
  }
  if (n === 5 && fxMem.hurry !== key && !state.mine && me()) { fxMem.hurry = key; Fx.haptic("hurry"); }
}

// ---- render dispatch -----------------------------------------------------------------
function keyFor(s) {
  const base = `${s.phase}:${s.gameNo}:${s.game?.i ?? ""}`;
  if (s.phase === "lobby") return base + ":" + JSON.stringify(s.players.map((x) => [x.id, x.connected, x.name, x.avatar])) + JSON.stringify(s.setup) + JSON.stringify(s.packs?.length) + s.hostId + ":" + (s.screens || 0);
  // Picking: the screen is rebuilt when my own pick lands; the "who's in" strip updates in place.
  if (s.phase === "pick") return base + ":" + (s.mine ?? "-") + ":" + s.hostId + ":" + (s.screens || 0);
  return base + ":" + s.hostId + ":" + (s.screens || 0) + ":" + JSON.stringify(s.players.map((x) => [x.id, x.connected, x.sins]));
}
// Background: the split screen for home, lobby and the final; darker while playing.
function setBg(phase) {
  document.body.dataset.bg = !phase || phase === "lobby" || phase === "final" ? "home" : "game";
}
function render(prev) {
  if (!state) return;
  setBg(state.phase);
  if (state.screen) return renderPresent(prev);
  const key = keyFor(state);
  if (key !== screenKey) {
    const prevPhase = screenKey.split(":").slice(0, 3).join(":");
    const newPhase = key.split(":").slice(0, 3).join(":");
    screenKey = key;
    document.body.classList.remove("is-home");
    tick.total = state.phaseEndsAt ? Math.max(1, state.phaseEndsAt - now()) : 1;
    const view = { lobby: renderLobby, pick: renderPick, reveal: renderReveal, final: renderFinal }[state.phase];
    const el = view();
    if (prevPhase === newPhase) el.classList.add("no-anim");
    // A TV is watching: phones get a reaction strip that throws emojis onto the big screen.
    if (state.screens && state.phase !== "lobby") el.append(Stage.reactBar((e) => send({ t: "react", e })));
    $app.replaceChildren(el);
    if (prevPhase !== newPhase) window.scrollTo({ top: 0 });
  } else if (state.phase === "pick") {
    updatePick();
  }
  const chip = $app.querySelector(".score-chip");
  if (chip) chip.textContent = `${me()?.sins ?? 0} 🍸`;
}

// ---- boot -----------------------------------------------------------------------------
const bootCode = (params.get("room") || "").toUpperCase();
const presentCode = (params.get("present") || "").toUpperCase().replace(/[^A-Z]/g, "");
const saved = bootCode && loadSession(bootCode);
// PICK YOUR SIN sounds on top of the kit: the confession sting.
Fx.register({
  sounds: {
    confess: (t, k) => { k.blip("sawtooth", 392, t, 0.22, 0.12, 196); k.blip("sawtooth", 370, t + 0.24, 0.22, 0.12, 185); k.blip("sawtooth", 349, t + 0.48, 0.6, 0.14, 98); },
  },
  patterns: { confess: [80, 60, 80, 60, 200] },
});
Fx.register({ sounds: scene.sounds });
Backdrop.mount({ img: ".bg__home", scene, sfx: Fx.sfx, level: Fx.level }); // the start photo answers pointer and taps
Fx.mount();
Stage.mount({ level: Fx.level });
Fx.autoTap();
if (presentCode.length === 4) startPresent(presentCode);
else if (params.has("present")) renderPresentSetup();
else if (saved?.pid) { session = saved; connect(); }
else if (!bootCode) resumeLast();
else renderHome();
setInterval(() => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: "ping" })); }, 25000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && session && wantSocket && (!ws || ws.readyState >= 2)) { retry = 0; connect(); }
});
// After a deploy: a page that was left open (or restored from the back/forward cache) on the home or lobby screen
// fetches the running version and reloads once if it is newer. In a room, the server's state message does the same.
async function checkBuild() {
  const r = await fetch("/api/build", { cache: "no-store" }).then((x) => x.json()).catch(() => null);
  if (!r?.build || r.build === BUILD) return;
  const key = "pys:reloaded:" + r.build;
  if (sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, "1");
  location.reload();
}
checkBuild();
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkBuild(); });
window.addEventListener("pageshow", (e) => { if (e.persisted && session && wantSocket && (!ws || ws.readyState >= 2)) { retry = 0; connect(); } });

// ---- TV stage (camera, lights, live reactions, moments of the night; see stage.js) ------
// stageMove(), stageOnState() and STAGE_GAME are this game's part; the rest is the same in every game.
const stagePlayer = (id) => state.players.find((p) => p.id === id);
const stageWho = (ids, s = state) => ids.map((id) => s.players.find((p) => p.id === id)).filter(Boolean).map((p) => ({ name: p.name, avatar: p.avatar }));
function stageCut(el) {
  const [move, flash, mood] = stageMove();
  Stage.mood(mood);
  if (move && !el.classList.contains("stg-reel")) Stage.cut(el, move, { flash });
}
function stageNight() {
  const key = `${STAGE_GAME}:${state.code}:${state.gameNo}`;
  if (ui.night?.key !== key) ui.night = Stage.night(key);
  return ui.night;
}
function stageOnReact(msg) {
  if (!state?.screen) return;
  Stage.react(stagePlayer(msg.pid), msg.e, avSrc);
  if (state.phase !== "lobby") stageNight().react(msg.e);
  const now = Date.now();
  if (now - (stageOnReact.at || 0) > 220) { stageOnReact.at = now; Fx.sfx("tap"); }
}
// Final on the TV: first the replay of the night's best moments, then the podium.
function stageReel() {
  const key = `${state.code}:${state.gameNo}`;
  if (ui.reelDone === key) return null;
  if (ui.reel?.key === key) return ui.reel;
  const night = stageNight();
  const best = night.reel(3).filter((m) => m.kind !== "pending");
  if (!best.length) { ui.reelDone = key; return null; }
  ui.reel = Stage.reel(best, { avatarSrc: avSrc, brand: STAGE_BRAND, onDone: () => { ui.reelDone = key; ui.reel = null; screenKey = ""; render(); } });
  ui.reel.key = key;
  return ui.reel;
}
const STAGE_GAME = "pick-your-sin";
const STAGE_BRAND = "pick your sin · tonight";
function stageMove() {
  const ph = state.phase;
  const move = { pick: "dolly", reveal: "crash", final: "crane" }[ph];
  const mood = ph === "lobby" ? "off" : ph === "reveal" ? "spot" : ph === "final" ? "party" : "sweep";
  return [move, ph === "reveal" ? "pink" : null, mood];
}
// Every reveal is a moment: a lone confession or a 50/50 split is drama, a hive mind less so.
function stageOnState(prev, s) {
  const g = s.game;
  if (!g || s.phase !== "reveal" || (prev?.phase === "reveal" && prev?.game?.i === g.i)) return;
  const r = g.results[g.results.length - 1];
  if (!r) return;
  const night = stageNight();
  const eyebrow = `question ${g.i + 1} · ${packOf(r.q.pack).name}`;
  const text = `${r.q.a}  or  ${r.q.b}`;
  if (r.kind === "lone") return night.moment(`q${g.i}`, { kind: "lone", eyebrow: `${eyebrow} · confession`, title: `${nameOf(r.lone)} stood alone`, text, people: stageWho([r.lone], s), drama: 3 });
  if (r.kind === "split") return night.moment(`q${g.i}`, { kind: "split", eyebrow: `${eyebrow} · 50/50`, title: "the room split in half", text, people: stageWho([...r.a, ...r.b].slice(0, 4), s), drama: 2 });
  if (r.kind === "unanimous") return night.moment(`q${g.i}`, { kind: "hive", eyebrow: `${eyebrow} · hive mind`, title: "everyone agreed", text, people: stageWho([...r.a, ...r.b].slice(0, 4), s), drama: 1 });
  const small = r.a.length < r.b.length ? r.a : r.b;
  night.moment(`q${g.i}`, { kind: "minority", eyebrow, title: `${small.map(nameOf).join(" & ")} outnumbered`, text, people: stageWho(small, s), drama: 1 });
}
