// Content database: booster packs, would-you-rather questions (option A = text, option B = data.b) and settings.
// One global Durable Object with SQLite storage. Edited through the admin dashboard (/admin).
import { DurableObject } from "cloudflare:workers";
import { DEFAULT_SETTINGS, KINDS, seedItems, type Kind, type Settings } from "./seed";
import type { Env } from "./worker";

export interface Item { id: number; kind: Kind; text: string; data: string; active: number }
export interface GameItem { id: number; text: string; data: any }
export type GameContent = Record<Kind, GameItem[]> & { settings: Settings };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

function cleanText(v: unknown, max = 300): string {
  return String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanKey(v: unknown): string {
  return String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 24);
}

function cleanData(kind: Kind, v: any, cur?: any): string {
  if (kind === "pack") {
    const color = /^#[0-9a-f]{6}$/i.test(String(v?.color ?? "")) ? String(v.color) : cur?.color ?? "#fc048c";
    return JSON.stringify({ key: cur?.key || cleanKey(v?.key) || "pack" + Date.now().toString(36), blurb: cleanText(v?.blurb ?? cur?.blurb, 140), color });
  }
  return JSON.stringify({ pack: cleanKey(v?.pack ?? cur?.pack) || "purechaos", b: v?.b !== undefined ? cleanText(v.b, 120) : cur?.b ?? "" });
}

export function playable(d: any): boolean {
  return typeof d?.b === "string" && d.b.length > 0;
}

function deepMerge<T>(base: T, patch: any): T {
  if (typeof base !== "object" || base === null) return (patch ?? base) as T;
  const out: any = Array.isArray(base) ? [...(base as any)] : { ...base };
  for (const k of Object.keys(base as any)) {
    if (patch && k in patch) {
      const bv = (base as any)[k];
      out[k] = typeof bv === "number" ? (Number.isFinite(Number(patch[k])) ? Number(patch[k]) : bv) : deepMerge(bv, patch[k]);
    }
  }
  return out;
}

export class Content extends DurableObject<Env> {
  sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  migrate() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, text TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', active INTEGER NOT NULL DEFAULT 1);
      CREATE INDEX IF NOT EXISTS items_kind ON items (kind);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    const seeded = this.sql.exec("SELECT value FROM settings WHERE key = 'seeded'").toArray();
    if (!seeded.length) this.seed();
    this.contentUpdates();
  }

  // Versioned content updates for the live database (the seed only runs once).
  // Add a block `if (v < N) { ...; set content_v = N }` for every change that must reach the live game.
  contentUpdates() {
    const row = this.sql.exec("SELECT value FROM settings WHERE key = 'content_v'").toArray()[0];
    const v = row ? Number(row.value) : 1;
    void v; // nothing yet
  }

  seed() {
    this.ctx.storage.transactionSync(() => {
      for (const it of seedItems()) this.sql.exec("INSERT INTO items (kind, text, data) VALUES (?, ?, ?)", it.kind, it.text, JSON.stringify(it.data ?? {}));
      this.sql.exec("INSERT INTO settings (key, value) VALUES ('game', ?), ('seeded', '1'), ('content_v', '1')", JSON.stringify(DEFAULT_SETTINGS));
    });
  }

  getSettings(): Settings {
    const row = this.sql.exec("SELECT value FROM settings WHERE key = 'game'").toArray()[0];
    return deepMerge(DEFAULT_SETTINGS, row ? JSON.parse(row.value as string) : {});
  }

  // ---- RPC used by game rooms ------------------------------------------------
  async getGameContent(): Promise<GameContent> {
    const out: any = { settings: this.getSettings() };
    for (const k of KINDS) out[k] = [];
    for (const r of this.sql.exec("SELECT id, kind, text, data FROM items WHERE active = 1 ORDER BY id").toArray() as any[]) {
      if (!out[r.kind]) continue;
      out[r.kind].push({ id: r.id, text: r.text, data: JSON.parse(r.data || "{}") });
    }
    // Only playable questions (both options filled in) of an active pack.
    const keys = new Set(out.pack.map((c: GameItem) => c.data?.key));
    out.question = out.question.filter((t: GameItem) => keys.has(t.data?.pack) && playable(t.data));
    return out as GameContent;
  }

  // Active booster packs for the lobby (before a game loads the full content).
  async packs() {
    const count: Record<string, number> = {};
    for (const r of this.sql.exec("SELECT data FROM items WHERE kind = 'question' AND active = 1").toArray() as any[]) {
      const d = JSON.parse(r.data || "{}");
      if (playable(d)) count[d.pack] = (count[d.pack] ?? 0) + 1;
    }
    return (this.sql.exec("SELECT text, data FROM items WHERE kind = 'pack' AND active = 1 ORDER BY id").toArray() as any[]).map((r) => {
      const d = JSON.parse(r.data || "{}");
      return { key: d.key, name: r.text, blurb: d.blurb ?? "", color: d.color ?? "#fc048c", count: count[d.key] ?? 0 };
    });
  }

  async publicSettings() {
    return this.getSettings();
  }

  // ---- Admin HTTP API (auth is checked in the worker) ------------------------
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const parts = url.pathname.replace(/^\/api\/admin\/?/, "").split("/").filter(Boolean);
    const [resource, idStr] = parts;
    const id = idStr ? Number(idStr) : null;
    const body: any = ["POST", "PUT", "PATCH"].includes(req.method) ? await req.json().catch(() => ({})) : {};

    try {
      if (resource === "content" && req.method === "GET") {
        return json({
          kinds: KINDS,
          items: (this.sql.exec("SELECT * FROM items ORDER BY kind, id").toArray() as any[]).map((r) => ({ ...r, data: JSON.parse(r.data || "{}") })),
          settings: this.getSettings(),
        });
      }

      if (resource === "settings" && req.method === "PUT") {
        const merged = deepMerge(DEFAULT_SETTINGS, body);
        this.sql.exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('game', ?)", JSON.stringify(merged));
        return json(merged);
      }

      if (resource === "settings" && req.method === "DELETE") {
        this.sql.exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('game', ?)", JSON.stringify(DEFAULT_SETTINGS));
        return json(DEFAULT_SETTINGS);
      }

      if (resource === "items") {
        if (req.method === "POST") {
          const kind = body.kind as Kind;
          if (!KINDS.includes(kind)) return json({ error: "Pick a type" }, 400);
          const text = cleanText(body.text, kind === "pack" ? 40 : 120);
          if (!text) return json({ error: "Text is required" }, 400);
          const row = this.sql.exec("INSERT INTO items (kind, text, data) VALUES (?, ?, ?) RETURNING *", kind, text, cleanData(kind, body.data ?? {})).one() as any;
          return json({ ...row, data: JSON.parse(row.data) });
        }
        if (req.method === "PUT" && id) {
          const cur = this.sql.exec("SELECT * FROM items WHERE id = ?", id).toArray()[0] as any;
          if (!cur) return json({ error: "Not found" }, 404);
          const kind = cur.kind as Kind;
          const text = body.text !== undefined ? cleanText(body.text, kind === "pack" ? 40 : 120) || cur.text : cur.text;
          const active = body.active !== undefined ? (body.active ? 1 : 0) : cur.active;
          const data = body.data !== undefined ? cleanData(kind, body.data, JSON.parse(cur.data || "{}")) : cur.data;
          const row = this.sql.exec("UPDATE items SET text = ?, active = ?, data = ? WHERE id = ? RETURNING *", text, active, data, id).one() as any;
          return json({ ...row, data: JSON.parse(row.data) });
        }
        if (req.method === "DELETE" && id) {
          this.sql.exec("DELETE FROM items WHERE id = ?", id);
          return json({ ok: true });
        }
      }
      return json({ error: "Not found" }, 404);
    } catch (e: any) {
      return json({ error: String(e?.message || e) }, 500);
    }
  }
}
