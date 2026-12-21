// Game room: one Durable Object per room code.
// It is the single source of truth for a game: players, the questions, every pick and the drinks.
//
// Flow: lobby -> (pick -> reveal) x questions -> final.
//
// Pick: everyone gets the same "would you rather" question and taps A or B. Picks are secret and final
// (no take-backs) until everyone has picked or the clock runs out. Reveal: the room sees who went where.
// The smaller side drinks; alone on a side (3+ players) drinks more and has to confess why; a 50/50 split
// means everyone drinks; whoever didn't pick in time drinks too (chicken).
import { DurableObject } from "cloudflare:workers";
import type { GameContent } from "./content";
import type { Settings } from "./seed";
import type { Env } from "./worker";
import { AVATARS, AVATAR_IDS } from "./avatars";
import { BUILD } from "./build";

type Phase = "lobby" | "pick" | "reveal" | "final";
type Side = "a" | "b";

interface Player {
  id: string;
  name: string;
  token: string;
  connected: boolean;
  joinedAt: number;
  color: number;
  avatar: string;
  sins: number; // sips this game
  odd: number; // times on the smaller side (incl. alone)
  herd: number; // times on the bigger side or a unanimous one
  chicken: number; // no pick in time
  bot?: { lean: number; pace: number }; // computer player: chance to pick A, seconds to think
}

interface Question { a: string; b: string; pack: string }

interface Result {
  a: string[];
  b: string[];
  none: string[]; // in the game but didn't pick (chickens)
  kind: "minority" | "lone" | "split" | "unanimous" | "empty";
  lone: string | null;
  sips: Record<string, number>;
}

interface Game {
  qs: Question[];
  i: number; // current question
  picks: Record<string, Side>[]; // per question
  botAt: Record<string, number>; // bots: when they pick the current question
  results: Result[];
}

interface RoomState {
  build?: string;
  code: string;
  createdAt: number;
  lastActivity: number;
  phase: Phase;
  phaseEndsAt: number | null;
  hostId: string | null;
  players: Record<string, Player>;
  parked?: Record<string, Player>; // left the lobby before the first game; kept so a reload gets the same seat back
  settings: Settings | null;
  gameNo: number;
  packs: string[] | null; // host's choice, null = all packs
  count: number; // questions per game, 0 = default
  packList?: { key: string; name: string; blurb: string; color: string; count: number }[];
  seen: string[]; // questions already played in this room (kept across rematches)
  game: Game | null;
}

const IDLE_TTL_MS = 3 * 60 * 60 * 1000;
const PLAYER_COLORS = 8;
const COUNTS = [8, 12, 16, 20];
const rnd = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

function clean(v: unknown, max: number): string {
  return String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
export function rid(n = 8): string {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => abc[x % abc.length]).join("");
}
export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Who drinks for one question. Pure, so the simulation can check it.
export function judge(a: string[], b: string[], none: string[], sips: Settings["sips"]): Result {
  const out: Result = { a, b, none, kind: "empty", lone: null, sips: {} };
  const add = (id: string, n: number) => { if (n > 0) out.sips[id] = (out.sips[id] ?? 0) + n; };
  const total = a.length + b.length;
  if (!total) out.kind = "empty";
  else if (!a.length || !b.length) out.kind = "unanimous";
  else if (a.length === b.length) { out.kind = "split"; for (const id of [...a, ...b]) add(id, sips.split); }
  else {
    const small = a.length < b.length ? a : b;
    if (small.length === 1 && total >= 3) { out.kind = "lone"; out.lone = small[0]; add(small[0], sips.lone); }
    else { out.kind = "minority"; for (const id of small) add(id, sips.minority); }
  }
  for (const id of none) add(id, sips.chicken);
  return out;
}

export class Room extends DurableObject<Env> {
  state: RoomState | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<RoomState>("state")) ?? null;
      const s = this.state;
      if (s && s.build !== BUILD) {
        // Room from an older version: keep the code and the players, drop any game in progress.
        s.build = BUILD;
        s.packs = s.packs ?? null; s.count = COUNTS.includes(s.count) ? s.count : 0; s.seen = s.seen ?? [];
        this.resetGame(s);
        const ids = AVATARS.map((a) => a.id);
        for (const p of Object.values(s.players ?? {})) {
          if (!p.avatar || !AVATAR_IDS.has(p.avatar)) p.avatar = shuffle(ids)[0];
          this.resetPlayer(p);
        }
        await ctx.storage.put("state", s);
      }
    });
  }

  resetPlayer(p: Player) { p.sins = 0; p.odd = 0; p.herd = 0; p.chicken = 0; }

  resetGame(s: RoomState) {
    s.phase = "lobby"; s.phaseEndsAt = null; s.settings = null; s.game = null;
  }

  async save() {
    if (!this.state) return;
    await this.ctx.storage.put("state", this.state);
    await this.schedule();
  }

  async schedule() {
    if (!this.state) return;
    const idleAt = this.state.lastActivity + IDLE_TTL_MS;
    let at = this.state.phaseEndsAt ? Math.min(this.state.phaseEndsAt, idleAt) : idleAt;
    const bot = this.nextBotAt();
    if (bot) at = Math.min(at, bot);
    await this.ctx.storage.setAlarm(at);
  }

  // ---- RPC from the worker ---------------------------------------------------
  async create(code: string): Promise<boolean> {
    if (this.state && Date.now() - this.state.lastActivity < IDLE_TTL_MS) return false;
    const now = Date.now();
    const s = { build: BUILD, code, createdAt: now, lastActivity: now, hostId: null, players: {}, gameNo: 0, packs: null, count: 0, seen: [] } as unknown as RoomState;
    this.resetGame(s);
    this.state = s;
    await this.save();
    return true;
  }

  async exists(): Promise<boolean> {
    return !!this.state && Date.now() - this.state.lastActivity < IDLE_TTL_MS;
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ pid: null });
    if (!(await this.exists())) {
      server.send(JSON.stringify({ t: "error", code: "no_room", message: "This room doesn't exist (anymore)." }));
      server.close(4404, "no room");
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- WebSocket handlers (hibernation API) ---------------------------------
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    try { await this.handleMessage(ws, raw); }
    catch (e: any) { console.error("room message failed", this.state?.code, e?.stack || e); try { this.sendError(ws, "server", "Something glitched. Try again."); } catch {} }
  }

  async handleMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (!this.state) return;
    let msg: any;
    try { msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)); } catch { return; }
    const att = (ws.deserializeAttachment() ?? {}) as { pid: string | null };
    const s = this.state;

    if (msg.t === "ping") { ws.send(JSON.stringify({ t: "pong", serverNow: Date.now() })); return; }
    s.lastActivity = Date.now();
    if (msg.t === "join") return this.onJoin(ws, msg);
    if (msg.t === "present") return this.onPresent(ws);

    const pid = att.pid;
    if (!pid || !s.players[pid]) { this.sendError(ws, "not_joined", "Join the room first."); return; }
    const isHost = s.hostId === pid;
    const me = s.players[pid];

    switch (msg.t) {
      case "react":
        return this.onReact(pid, msg.e);
      case "start":
        if (!isHost) return this.sendError(ws, "not_host", "Only the host can start.");
        return this.startGame(ws);
      case "avatar":
        if (!AVATAR_IDS.has(msg.id)) return;
        me.avatar = msg.id;
        return this.commit();
      case "setup": {
        if (!isHost || s.phase !== "lobby") return;
        if (Array.isArray(msg.packs)) s.packs = msg.packs.map((x: unknown) => clean(x, 24)).filter(Boolean).slice(0, 40);
        if (msg.packs === null) s.packs = null;
        if (COUNTS.includes(Number(msg.count))) s.count = Number(msg.count);
        return this.commit();
      }
      case "pick":
        return this.onPick(ws, pid, msg);
      case "bot_add":
        if (!isHost || s.phase !== "lobby") return;
        return this.addBot(ws);
      case "skip":
        if (!isHost || s.phase === "lobby" || s.phase === "final") return;
        return this.advance();
      case "again":
        if (!isHost || s.phase !== "final") return;
        this.resetGame(s);
        return this.commit();
      case "kick": {
        if (!isHost || msg.pid === pid || !s.players[msg.pid]) return;
        for (const other of this.ctx.getWebSockets()) {
          const a = other.deserializeAttachment() as { pid: string | null };
          if (a?.pid === msg.pid) { other.send(JSON.stringify({ t: "kicked" })); other.close(4000, "kicked"); }
        }
        delete s.players[msg.pid];
        if (s.game) { delete s.game.picks[s.game.i]?.[msg.pid]; delete s.game.botAt[msg.pid]; }
        if (s.phase === "pick" && this.allPicked()) return this.advance();
        return this.commit();
      }
    }
  }

  async commit() {
    await this.save();
    this.broadcast();
  }

  async webSocketClose(ws: WebSocket) { try { if ((ws.deserializeAttachment() as any)?.screen) { this.broadcast(ws); return; } await this.onDisconnect(ws); } catch (e: any) { console.error("close failed", e?.stack || e); } }
  async webSocketError(ws: WebSocket) { try { await this.onDisconnect(ws); } catch (e: any) { console.error("error handler failed", e?.stack || e); } }

  async onDisconnect(ws: WebSocket) {
    const s = this.state;
    if (!s) return;
    const att = ws.deserializeAttachment() as { pid: string | null } | null;
    const pid = att?.pid;
    if (!pid || !s.players[pid]) return;
    const stillOpen = this.ctx.getWebSockets().some((o) => o !== ws && o.readyState === WebSocket.OPEN && (o.deserializeAttachment() as any)?.pid === pid);
    if (stillOpen) return;
    s.players[pid].connected = false;
    if (s.phase === "lobby" && !s.gameNo) { (s.parked ??= {})[pid] = s.players[pid]; delete s.players[pid]; }
    if (s.hostId === pid) s.hostId = this.humanIds()[0] ?? s.hostId;
    if (s.phase === "pick" && this.allPicked()) return this.advance();
    await this.commit();
  }

  async alarm() {
    try { await this.onAlarm(); }
    catch (e: any) {
      console.error("room alarm failed", this.state?.code, e?.stack || e);
      if (this.state?.phaseEndsAt) { this.state.phaseEndsAt = Date.now() + 3000; await this.save(); }
    }
  }

  async onAlarm() {
    const s = this.state;
    if (!s) return;
    const now = Date.now();
    if (now - s.lastActivity >= IDLE_TTL_MS) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4410, "expired");
      await this.ctx.storage.deleteAll();
      this.state = null;
      return;
    }
    if (s.phaseEndsAt && now >= s.phaseEndsAt - 250) await this.advance();
    else if (await this.runBots(now)) return;
    else await this.schedule();
  }

  // ---- Actions ---------------------------------------------------------------
  async onJoin(ws: WebSocket, msg: any) {
    const s = this.state!;
    let player = msg.pid && s.players[msg.pid];
    // Back in the lobby after a reload, a wrong tap or an app switch: same name, avatar and seat as before.
    const back = msg.pid ? s.parked?.[msg.pid] : undefined;
    if (back) delete s.parked![msg.pid];
    const clash = (o: Player) => (["avatar", "color"] as const).some((k) => (back as any)?.[k] !== undefined && (o as any)[k] === (back as any)[k]);
    if (!player && back && back.token === msg.token && s.phase === "lobby" && !Object.values(s.players).some(clash)) player = s.players[back.id] = back;
    if (player && player.token === msg.token) {
      player.connected = true;
    } else {
      const max = s.settings?.game.maxPlayers ?? (await this.contentStub().publicSettings()).game.maxPlayers;
      if (Object.keys(s.players).length >= max) return this.sendError(ws, "full", "This room is full.");
      let name = clean(msg.name, 16) || "Sinner";
      const taken = new Set(Object.values(s.players).map((p) => p.name.toLowerCase()));
      let n = 2;
      const base = name;
      while (taken.has(name.toLowerCase())) name = `${base.slice(0, 14)}${n++}`;
      const used = new Set(Object.values(s.players).map((p) => p.color));
      let color = 0;
      while (used.has(color) && color < PLAYER_COLORS - 1) color++;
      const takenAv = new Set(Object.values(s.players).map((p) => p.avatar));
      const freeAv = AVATARS.map((a) => a.id).filter((a) => !takenAv.has(a));
      const avatar = shuffle(freeAv.length ? freeAv : AVATARS.map((a) => a.id))[0];
      player = { id: rid(10), name, token: rid(24), connected: true, joinedAt: Date.now(), color, avatar } as Player;
      this.resetPlayer(player);
      s.players[player.id] = player;
    }
    if (!s.hostId || !s.players[s.hostId] || !s.players[s.hostId].connected || s.players[s.hostId].bot) s.hostId = player.id;
    if (!s.packList || s.phase === "lobby") s.packList = (await this.contentStub().packs()) as unknown as RoomState["packList"];
    ws.serializeAttachment({ pid: player.id });
    ws.send(JSON.stringify({ t: "welcome", pid: player.id, token: player.token, code: s.code, build: BUILD }));
    await this.commit();
  }

  // Live reactions: a phone throws an emoji onto the big screen. Not game state: nothing is saved,
  // only Presentation Mode screens get it. One per player every 400 ms.
  private reactAt = new Map<string, number>();
  onReact(pid: string, e: unknown) {
    const i = Number(e);
    if (!Number.isInteger(i) || i < 0 || i > 5) return;
    const now = Date.now();
    if (now - (this.reactAt.get(pid) ?? 0) < 400) return;
    this.reactAt.set(pid, now);
    const out = JSON.stringify({ t: "react", pid, e: i });
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN || !(ws.deserializeAttachment() as any)?.screen) continue;
      try { ws.send(out); } catch { /* closing */ }
    }
  }

  // Presentation Mode: a big screen (TV, beamer) that watches the room without playing.
  async onPresent(ws: WebSocket) {
    const s = this.state!;
    ws.serializeAttachment({ pid: null, screen: true });
    ws.send(JSON.stringify({ t: "welcome", screen: true, code: s.code, build: BUILD }));
    await this.commit();
  }

  // Draw n questions from the chosen packs: fresh ones first, packs mixed (no pack twice in a row if it can be helped).
  draw(content: GameContent, n: number): Question[] {
    const s = this.state!;
    const want = (p: string) => !s.packs || s.packs.includes(p);
    const pool = content.question.filter((q) => want(q.data.pack)).map((q) => ({ a: q.text, b: String(q.data.b), pack: String(q.data.pack) }));
    let fresh = shuffle(pool.filter((q) => !s.seen.includes(q.a)));
    if (fresh.length < n) {
      s.seen = s.seen.filter((t) => !pool.some((q) => q.a === t));
      fresh = [...fresh, ...shuffle(pool.filter((q) => !fresh.includes(q)))];
    }
    const out: Question[] = [];
    while (out.length < n && fresh.length) {
      const last = out[out.length - 1]?.pack;
      const i = Math.max(0, fresh.findIndex((q) => q.pack !== last));
      out.push(fresh.splice(i, 1)[0]);
    }
    s.seen = [...s.seen, ...out.map((q) => q.a)].slice(-600);
    // Sides are shuffled too, so the "naughty" option isn't always on the same side.
    return out.map((q) => (rnd() < 0.5 ? q : { a: q.b, b: q.a, pack: q.pack }));
  }

  async startGame(ws: WebSocket) {
    const s = this.state!;
    if (s.phase !== "lobby" && s.phase !== "final") return;
    const content = (await this.contentStub().getGameContent()) as unknown as GameContent;
    if (this.connectedIds().length < content.settings.game.minPlayers) {
      return this.sendError(ws, "too_few", `You need at least ${content.settings.game.minPlayers} players. No friends around? Add a bot.`);
    }
    const qs = this.draw(content, s.count || content.settings.game.questions);
    if (!qs.length) return this.sendError(ws, "no_content", "No questions in the chosen packs. Pick another pack.");
    this.resetGame(s);
    s.settings = content.settings;
    for (const p of Object.values(s.players)) {
      if (!p.connected) { delete s.players[p.id]; continue; }
      this.resetPlayer(p);
    }
    s.gameNo += 1;
    s.game = { qs, i: 0, picks: [{}], botAt: {}, results: [] };
    this.openQuestion();
    await this.commit();
  }

  // ---- Engine ----------------------------------------------------------------
  connectedIds(): string[] {
    return Object.values(this.state!.players).sort((a, b) => a.joinedAt - b.joinedAt).filter((p) => p.connected).map((p) => p.id);
  }
  humanIds(): string[] {
    return this.connectedIds().filter((id) => !this.state!.players[id].bot);
  }

  setPhase(phase: Phase, seconds: number | null) {
    const s = this.state!;
    s.phase = phase;
    s.phaseEndsAt = seconds ? Date.now() + seconds * 1000 : null;
  }

  openQuestion() {
    const s = this.state!;
    const g = s.game!;
    g.picks[g.i] ??= {};
    g.botAt = {};
    const pace = (s.settings?.game.botPace ?? 100) / 100;
    for (const id of this.connectedIds()) {
      const p = s.players[id];
      if (p.bot) g.botAt[id] = Date.now() + p.bot.pace * (0.5 + rnd()) * 1000 * Math.max(0.02, pace);
    }
    this.setPhase("pick", s.settings!.timers.pickSeconds);
  }

  allPicked(): boolean {
    const g = this.state!.game;
    if (!g) return false;
    const picks = g.picks[g.i] ?? {};
    const ids = this.connectedIds();
    return ids.length > 0 && ids.every((id) => picks[id]);
  }

  async onPick(ws: WebSocket, pid: string, msg: any) {
    const s = this.state!;
    const g = s.game;
    if (s.phase !== "pick" || !g) return;
    if (Number(msg.q) !== g.i) return; // a late resend for an older question
    if (msg.side !== "a" && msg.side !== "b") return;
    const picks = g.picks[g.i];
    if (picks[pid]) return; // no take-backs (a resend of the same tap is ignored quietly)
    picks[pid] = msg.side;
    if (this.allPicked()) return this.advance();
    await this.commit();
  }

  // ---- Bots ------------------------------------------------------------------
  async addBot(ws: WebSocket) {
    const s = this.state!;
    const max = (await this.contentStub().publicSettings()).game.maxPlayers;
    if (Object.keys(s.players).length >= max) return this.sendError(ws, "full", "The room is full.");
    const takenAv = new Set(Object.values(s.players).map((p) => p.avatar));
    const free = AVATARS.filter((a) => !takenAv.has(a.id));
    const av = shuffle(free.length ? free : AVATARS)[0];
    const taken = new Set(Object.values(s.players).map((p) => p.name.toLowerCase()));
    let name = av.name.slice(0, 16), n = 2;
    while (taken.has(name.toLowerCase())) name = `${av.name.slice(0, 14)}${n++}`;
    const used = new Set(Object.values(s.players).map((p) => p.color));
    let color = 0;
    while (used.has(color) && color < PLAYER_COLORS - 1) color++;
    // Every bot has a slight taste: some lean to option A, some to B, so they don't just flip coins.
    const p = { id: rid(10), name, token: rid(24), connected: true, joinedAt: Date.now(), color, avatar: av.id,
      bot: { lean: 0.3 + rnd() * 0.4, pace: 3 + rnd() * 6 } } as Player;
    this.resetPlayer(p);
    s.players[p.id] = p;
    await this.commit();
  }

  nextBotAt(): number | null {
    const s = this.state!;
    if (s.phase !== "pick" || !s.game) return null;
    const ts = Object.values(s.game.botAt);
    return ts.length ? Math.min(...ts) : null;
  }

  // Let every bot whose time is up pick. True when that ended the question (already saved and broadcast).
  async runBots(now: number): Promise<boolean> {
    const s = this.state!;
    const g = s.game;
    if (s.phase !== "pick" || !g) return false;
    let moved = false;
    for (const [id, at] of Object.entries(g.botAt)) {
      if (at > now + 250) continue;
      delete g.botAt[id];
      const p = s.players[id];
      if (!p?.bot || g.picks[g.i][id]) continue;
      g.picks[g.i][id] = rnd() < p.bot.lean ? "a" : "b";
      moved = true;
    }
    if (!moved) return false;
    if (this.allPicked()) { await this.advance(); return true; }
    await this.commit();
    return true;
  }

  // Close the question: count the sides, pour the drinks, update the stats.
  scoreQuestion() {
    const s = this.state!;
    const g = s.game!;
    const picks = g.picks[g.i] ?? {};
    const a = Object.keys(picks).filter((id) => picks[id] === "a" && s.players[id]);
    const b = Object.keys(picks).filter((id) => picks[id] === "b" && s.players[id]);
    const none = this.connectedIds().filter((id) => !picks[id]);
    const res = judge(a, b, none, s.settings!.sips);
    g.results[g.i] = res;
    const small = res.kind === "minority" || res.kind === "lone" ? (a.length < b.length ? a : b) : [];
    const big = res.kind === "unanimous" ? [...a, ...b] : res.kind === "minority" || res.kind === "lone" ? (a.length < b.length ? b : a) : [];
    for (const id of small) s.players[id].odd++;
    for (const id of big) s.players[id].herd++;
    for (const id of none) s.players[id].chicken++;
    for (const [id, n] of Object.entries(res.sips)) if (s.players[id]) s.players[id].sins += n;
  }

  // Timer ran out, everyone picked, or the host skipped: next step.
  async advance() {
    const s = this.state!;
    const g = s.game;
    if (!g) { this.setPhase("lobby", null); return this.commit(); }
    if (s.phase === "pick") {
      this.scoreQuestion();
      g.botAt = {};
      this.setPhase("reveal", s.settings!.timers.revealSeconds);
      return this.commit();
    }
    if (s.phase === "reveal") {
      if (g.i + 1 < g.qs.length) {
        g.i += 1;
        g.picks[g.i] = {};
        this.openQuestion();
      } else {
        this.setPhase("final", null);
      }
      return this.commit();
    }
  }

  // ---- Views -----------------------------------------------------------------
  contentStub() {
    return this.env.CONTENT.get(this.env.CONTENT.idFromName("global"));
  }

  sendError(ws: WebSocket, code: string, message: string) {
    ws.send(JSON.stringify({ t: "error", code, message }));
  }

  broadcast(closing?: WebSocket) {
    const s = this.state!;
    const sockets = this.ctx.getWebSockets().filter((w) => w !== closing);
    const screens = sockets.filter((w) => w.readyState === WebSocket.OPEN && (w.deserializeAttachment() as any)?.screen).length;
    let view: string | null = null;
    const g = s.game;
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() as { pid: string | null; screen?: boolean } | null;
      if (!att?.pid && !att?.screen) continue;
      // One shared view; "me" and the player's own secret pick ("mine") are added per socket.
      view ??= JSON.stringify({ ...this.view(), screens });
      let out = view;
      if (att.screen) out = out.replace('"me":null', '"me":null,"screen":true');
      else {
        const mine = g && s.phase === "pick" ? g.picks[g.i]?.[att.pid!] ?? null : null;
        out = out.replace('"me":null', `"me":${JSON.stringify(att.pid)}`).replace('"mine":null', `"mine":${JSON.stringify(mine)}`);
      }
      try { ws.send(out); } catch { /* socket closing */ }
    }
  }

  view() {
    const s = this.state!;
    const g = s.game;
    const picks = g && s.phase === "pick" ? g.picks[g.i] ?? {} : {};
    const players = Object.values(s.players).sort((a, b) => a.joinedAt - b.joinedAt).map((x) => ({
      id: x.id, name: x.name, connected: x.connected, color: x.color, avatar: x.avatar, bot: !!x.bot,
      sins: x.sins, odd: x.odd, herd: x.herd, chicken: x.chicken,
      picked: !!picks[x.id], // during a pick only *whether* someone picked, never what
    }));
    const out: any = {
      t: "state",
      me: null,
      mine: null,
      build: BUILD,
      serverNow: Date.now(),
      code: s.code,
      hostId: s.hostId,
      phase: s.phase,
      phaseEndsAt: s.phaseEndsAt,
      gameNo: s.gameNo,
      players,
      setup: { packs: s.packs, count: s.count || s.settings?.game.questions || 12, counts: COUNTS },
      packs: s.packList ?? [],
      sips: s.settings?.sips ?? null,
    };
    if (g) {
      out.game = {
        n: g.qs.length, i: g.i,
        q: g.qs[g.i],
        // Results of every revealed question (the history powers soulmates, nemesis and the final).
        results: g.results.slice(0, s.phase === "pick" ? g.i : g.i + 1).map((r, i) => ({ ...r, q: g.qs[i] })),
      };
    }
    return out;
  }
}
