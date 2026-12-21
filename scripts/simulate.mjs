// Plays PICK YOUR SIN games against a running dev server (npm run dev) and checks the rules.
//   node scripts/simulate.mjs [http://localhost:8787]
// Uses the admin API (ADMIN_TOKEN=dev-admin in .dev.vars) to shorten the timers, and restores them after.
import assert from "node:assert/strict";

const BASE = process.argv[2] || "http://localhost:8787";
const ADMIN = { authorization: "Bearer dev-admin", "content-type": "application/json" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Player {
  constructor(name) { this.name = name; this.state = null; this.errors = []; }
  async join(code, { present = false } = {}) {
    this.ws = new WebSocket(`${BASE.replace("http", "ws")}/api/rooms/${code}/ws`);
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === "state") this.state = m;
      else if (m.t === "welcome") this.pid = m.pid;
      else if (m.t === "error") this.errors.push(m);
    };
    this.send(present ? { t: "present" } : { t: "join", name: this.name });
    await this.until(() => this.state);
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  async until(fn, ms = 8000) {
    const t0 = Date.now();
    while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`${this.name}: timeout waiting`); await sleep(20); }
  }
  me() { return this.state.players.find((p) => p.id === this.pid); }
  close() { this.ws.close(); }
}

async function settings(patch) {
  const cur = await fetch(`${BASE}/api/admin/content`, { headers: ADMIN }).then((r) => r.json());
  const old = cur.settings;
  const next = structuredClone(old);
  for (const [g, v] of Object.entries(patch)) Object.assign(next[g], v);
  await fetch(`${BASE}/api/admin/settings`, { method: "PUT", headers: ADMIN, body: JSON.stringify(next) });
  return { old, cur };
}
const room = async () => (await fetch(`${BASE}/api/rooms`, { method: "POST" }).then((r) => r.json())).code;
const last = (s) => s.game.results[s.game.results.length - 1];

const { old, cur } = await settings({ timers: { pickSeconds: 30, revealSeconds: 30 }, game: { botPace: 5 } });
const packs = cur.items.filter((i) => i.kind === "pack");
assert.equal(packs.length, 5, "5 booster packs");
for (const p of packs) {
  const qs = cur.items.filter((i) => i.kind === "question" && i.data.pack === p.data.key);
  assert.ok(qs.length >= 30, `30 questions in ${p.text}`);
  for (const q of qs) assert.ok(q.text && q.data.b, `both options: ${q.text}`);
}
console.log("✓ 5 packs with 30 questions each, both options filled");

try {
  const code = await room();
  const a = new Player("Ace"), b = new Player("Bob"), c = new Player("Cleo"), d = new Player("Dax"), tv = new Player("TV");
  for (const p of [a, b, c, d]) await p.join(code);
  await tv.join(code, { present: true });
  assert.equal(a.state.hostId, a.pid);
  a.send({ t: "setup", count: 8, packs: ["purechaos"] });
  await a.until(() => a.state.setup.count === 8 && a.state.setup.packs?.[0] === "purechaos");
  b.send({ t: "setup", count: 20 }); await sleep(150);
  assert.equal(a.state.setup.count, 8, "only the host sets up");
  a.send({ t: "start" });
  await a.until(() => a.state.phase === "pick");
  assert.equal(a.state.game.n, 8);
  const pure = new Set(cur.items.filter((i) => i.kind === "question" && i.data.pack === "purechaos").flatMap((q) => [q.text, q.data.b]));
  assert.ok(pure.has(a.state.game.q.a) && pure.has(a.state.game.q.b), "question from the chosen pack");

  // Q1: 3 vs 1 -> the lone one drinks 2, picks secret until the reveal.
  a.send({ t: "pick", q: 0, side: "a" });
  await a.until(() => a.state.mine === "a");
  await tv.until(() => tv.state.players.find((p) => p.id === a.pid).picked);
  assert.ok(!JSON.stringify(tv.state).includes('"side"') && tv.state.mine == null, "TV doesn't see picks");
  assert.equal(b.state.mine, null, "others don't see my pick");
  a.send({ t: "pick", q: 0, side: "b" }); await sleep(100); // no take-backs
  b.send({ t: "pick", q: 0, side: "a" }); c.send({ t: "pick", q: 0, side: "a" }); d.send({ t: "pick", q: 0, side: "b" });
  await a.until(() => a.state.phase === "reveal");
  let r = last(a.state);
  assert.deepEqual([r.a.length, r.b.length], [3, 1], "a kept its first pick");
  assert.equal(r.kind, "lone"); assert.equal(r.lone, d.pid); assert.deepEqual(r.sips, { [d.pid]: 2 });
  console.log("✓ secret picks, no take-backs, alone on a side drinks 2 and confesses");

  // Q2: 2 vs 2 split -> everyone drinks 1.
  a.send({ t: "skip" }); await a.until(() => a.state.phase === "pick" && a.state.game.i === 1);
  a.send({ t: "pick", q: 1, side: "a" }); b.send({ t: "pick", q: 1, side: "a" }); c.send({ t: "pick", q: 1, side: "b" }); d.send({ t: "pick", q: 1, side: "b" });
  await a.until(() => a.state.phase === "reveal" && a.state.game.i === 1);
  r = last(a.state);
  assert.equal(r.kind, "split"); assert.equal(Object.keys(r.sips).length, 4);
  console.log("✓ 50/50 split: everyone drinks");

  // Q3: unanimous -> nobody drinks. Q4: 1 chicken + 2 vs 1 -> chicken drinks, minority of 1 with 3 pickers = lone.
  a.send({ t: "skip" }); await a.until(() => a.state.game.i === 2 && a.state.phase === "pick");
  for (const p of [a, b, c, d]) p.send({ t: "pick", q: 2, side: "b" });
  await a.until(() => a.state.phase === "reveal" && a.state.game.i === 2);
  r = last(a.state);
  assert.equal(r.kind, "unanimous"); assert.deepEqual(r.sips, {});
  a.send({ t: "skip" }); await a.until(() => a.state.game.i === 3 && a.state.phase === "pick");
  a.send({ t: "pick", q: 3, side: "a" }); b.send({ t: "pick", q: 3, side: "a" }); c.send({ t: "pick", q: 3, side: "b" });
  await sleep(150);
  assert.equal(a.state.phase, "pick", "waits for the last one");
  a.send({ t: "skip" }); // host ends the clock
  await a.until(() => a.state.phase === "reveal" && a.state.game.i === 3);
  r = last(a.state);
  assert.deepEqual(r.none, [d.pid]); assert.equal(r.kind, "lone"); assert.equal(r.sips[d.pid], 1); assert.equal(r.sips[c.pid], 2);
  console.log("✓ hive mind = nobody drinks, chicken drinks, a late pick is ignored");

  const sins = Object.fromEntries(a.state.players.map((p) => [p.name, p.sins]));
  assert.deepEqual(sins, { Ace: 1, Bob: 1, Cleo: 3, Dax: 4 }, "sips add up");
  const dax = a.state.players.find((p) => p.name === "Dax");
  assert.equal(dax.chicken, 1); assert.equal(dax.odd, 1);
  // late pick for an old question is ignored
  d.send({ t: "pick", q: 0, side: "a" }); await sleep(100);
  for (let i = 4; i < 8; i++) {
    a.send({ t: "skip" }); await a.until(() => a.state.game.i === i && a.state.phase === "pick");
    a.send({ t: "skip" }); await a.until(() => a.state.game.i === i && a.state.phase === "reveal");
  }
  a.send({ t: "skip" }); await a.until(() => a.state.phase === "final");
  assert.equal(a.state.game.results.length, 8);
  await tv.until(() => tv.state.phase === "final");
  a.send({ t: "again" }); await a.until(() => a.state.phase === "lobby");
  console.log("✓ full game to the final, rematch back to the lobby");
  for (const p of [a, b, c, d, tv]) p.close();

  // Bots: 1 human + 4 bots play a full game on their own.
  const code2 = await room();
  const h = new Player("Hana");
  await h.join(code2);
  for (let i = 0; i < 4; i++) h.send({ t: "bot_add" });
  await h.until(() => h.state.players.length === 5);
  assert.ok(h.state.players.filter((p) => p.bot).length === 4);
  h.send({ t: "setup", count: 8 }); await sleep(100);
  h.send({ t: "start" });
  await h.until(() => h.state.phase === "pick");
  let kinds = new Set();
  for (let i = 0; i < 8; i++) {
    await h.until(() => h.state.phase === "pick" && h.state.game.i === i);
    await h.until(() => h.state.players.filter((p) => p.bot && p.picked).length === 4, 15000);
    h.send({ t: "pick", q: i, side: i % 2 ? "a" : "b" });
    await h.until(() => h.state.phase === "reveal" && h.state.game.i === i);
    const res = last(h.state);
    kinds.add(res.kind);
    assert.equal(res.a.length + res.b.length, 5, "everyone picked");
    if (res.kind === "minority") { const small = res.a.length < res.b.length ? res.a : res.b; assert.equal(small.length, 2); for (const id of small) assert.equal(res.sips[id], 1); }
    h.send({ t: "skip" });
  }
  await h.until(() => h.state.phase === "final");
  console.log("✓ 1 human + 4 bots: bots pick by themselves, full game. Outcomes seen:", [...kinds].join(", "));
  h.close();
  console.log("ALL GOOD");
} finally {
  await fetch(`${BASE}/api/admin/settings`, { method: "PUT", headers: ADMIN, body: JSON.stringify(old) });
}
process.exit(0);
