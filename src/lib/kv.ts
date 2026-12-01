/**
 * Small key/value store for app data that used to live in Upstash Redis.
 *
 * Primary: Cloudflare D1 (binding ALERT_DB, table alert_state — the same table
 * the briefing and alert state already use). No daily command cap.
 *
 * Upstash is now only a read-through migration source: when a durable key is
 * missing from D1 we look it up once in Upstash (if credentials are still set),
 * copy it into D1, and never ask Upstash for that key again in this isolate.
 * Pure caches (AI briefs, publisher-link cache) are never migrated — a miss is
 * cheap to rebuild. Writes never go to Upstash while D1 is available.
 *
 * Legacy-value repair: several modules used to call Upstash `POST /set/<key>`
 * with a JSON body of `{value, ex}`. Upstash stores the request body verbatim,
 * so those keys hold the wrapper object (and never expired). unwrapLegacy()
 * turns such values back into the intended string on read.
 *
 * All functions fail soft (return null / [] / no-op) except where noted, so a
 * storage problem degrades features rather than breaking page loads.
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database } from "@cloudflare/workers-types";

/** Key prefixes worth migrating from Upstash on a D1 miss. */
const MIGRATE_PREFIXES = [
  "app:article-library:",
  "app:penalties-extra:",
  "app:fincen-extra:",
  "article_cache_v1",
  "ofac-override-v1:",
];

const triedUpstash = new Set<string>();
const UPSTASH_TIMEOUT_MS = 2500;

async function d1(): Promise<D1Database | null> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return (env as { ALERT_DB?: D1Database }).ALERT_DB ?? null;
  } catch {
    return null;
  }
}

function upstash(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

async function upstashPipeline(commands: (string | number)[][]): Promise<unknown[] | null> {
  const cfg = upstash();
  if (!cfg || commands.length === 0) return null;
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(UPSTASH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = await res.json() as { result?: unknown; error?: string }[];
    return data.map(item => item.error ? null : item.result ?? null);
  } catch {
    return null;
  }
}

/** Undo the `{value, ex}` wrapper written by the old buggy Upstash SET calls. */
export function unwrapLegacy(raw: string | null): string | null {
  if (raw === null || raw[0] !== "{") return raw;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const keys = Object.keys(parsed);
    if (
      typeof parsed.value === "string" &&
      keys.every(k => k === "value" || k === "ex") &&
      keys.length <= 2
    ) {
      return parsed.value;
    }
  } catch { /* not JSON — return as is */ }
  return raw;
}

function shouldMigrate(key: string): boolean {
  return MIGRATE_PREFIXES.some(prefix => key.startsWith(prefix));
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

async function maybeCleanup(db: D1Database): Promise<void> {
  if (Math.random() > 0.01) return;
  try {
    await db.prepare("DELETE FROM alert_state WHERE expires_at IS NOT NULL AND expires_at <= ?1")
      .bind(nowSeconds()).run();
  } catch { /* best effort */ }
}

async function d1Write(db: D1Database, pairs: { key: string; value: string }[], ttlSeconds?: number): Promise<void> {
  if (pairs.length === 0) return;
  const expiresAt = ttlSeconds ? nowSeconds() + ttlSeconds : null;
  await db.batch(pairs.map(({ key, value }) => db.prepare(
    "INSERT INTO alert_state (key, value, expires_at) VALUES (?1, ?2, ?3) " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at",
  ).bind(key, value, expiresAt)));
}

/** Batch read. Missing keys come back as null. */
export async function kvMGet(keys: string[]): Promise<(string | null)[]> {
  if (keys.length === 0) return [];
  const db = await d1();

  if (!db) {
    // No D1 (local dev without bindings): read Upstash directly.
    const results = await upstashPipeline(keys.map(k => ["GET", k]));
    return keys.map((_, i) => unwrapLegacy((results?.[i] as string | null) ?? null));
  }

  let values: (string | null)[];
  try {
    const now = nowSeconds();
    const rows = await db.batch(keys.map(key => db.prepare(
      "SELECT value FROM alert_state WHERE key = ?1 AND (expires_at IS NULL OR expires_at > ?2)",
    ).bind(key, now)));
    values = rows.map(r => (r.results[0] as { value?: string } | undefined)?.value ?? null);
  } catch (error) {
    console.warn("[kv] D1 read failed:", String(error).slice(0, 120));
    return keys.map(() => null);
  }

  // Read-through migration for durable keys that D1 doesn't have yet.
  const missing = keys
    .map((key, i) => ({ key, i }))
    .filter(({ key, i }) => values[i] === null && shouldMigrate(key) && !triedUpstash.has(key));
  if (missing.length > 0 && upstash()) {
    missing.forEach(({ key }) => triedUpstash.add(key));
    const legacy = await upstashPipeline(missing.map(({ key }) => ["GET", key]));
    const found: { key: string; value: string }[] = [];
    missing.forEach(({ key, i }, j) => {
      const value = unwrapLegacy((legacy?.[j] as string | null) ?? null);
      if (value !== null) {
        values[i] = value;
        found.push({ key, value });
      }
    });
    if (found.length > 0) {
      try {
        await d1Write(db, found);
        console.log(`[kv] migrated ${found.length} key(s) from Upstash to D1`);
      } catch (error) {
        console.warn("[kv] migration write failed:", String(error).slice(0, 120));
      }
    }
  }

  await maybeCleanup(db);
  return values;
}

export async function kvGet(key: string): Promise<string | null> {
  return (await kvMGet([key]))[0] ?? null;
}

/**
 * Batch write. Throws only when `strict` is set (callers that must report a
 * failed save to the user, e.g. /api/ofac-update); otherwise logs and continues.
 */
export async function kvMSet(
  pairs: { key: string; value: string }[],
  options: { ttlSeconds?: number; strict?: boolean } = {},
): Promise<void> {
  if (pairs.length === 0) return;
  try {
    const db = await d1();
    if (db) {
      await d1Write(db, pairs, options.ttlSeconds);
      return;
    }
    // No D1: write Upstash with the correct command shape (SET key value [EX ttl]).
    const commands = pairs.map(({ key, value }) =>
      options.ttlSeconds ? ["SET", key, value, "EX", options.ttlSeconds] : ["SET", key, value],
    );
    const result = await upstashPipeline(commands);
    if (!result) throw new Error("No storage backend accepted the write");
  } catch (error) {
    if (options.strict) throw error;
    console.warn("[kv] write failed:", String(error).slice(0, 120));
  }
}

export async function kvSet(
  key: string,
  value: string,
  options: { ttlSeconds?: number; strict?: boolean } = {},
): Promise<void> {
  await kvMSet([{ key, value }], options);
}

/** Delete keys from D1 and (best effort) Upstash. Returns how many D1 rows were removed. */
export async function kvDel(keys: string[]): Promise<number> {
  if (keys.length === 0) return 0;
  let deleted = 0;
  const db = await d1();
  if (db) {
    try {
      const results = await db.batch(keys.map(key =>
        db.prepare("DELETE FROM alert_state WHERE key = ?1").bind(key),
      ));
      deleted = results.reduce((sum, r) => sum + (r.meta.changes ?? 0), 0);
    } catch (error) {
      console.warn("[kv] delete failed:", String(error).slice(0, 120));
    }
  }
  // Also remove the legacy copy so read-through migration can't resurrect it.
  await upstashPipeline(keys.map(k => ["DEL", k]));
  keys.forEach(k => triedUpstash.add(k));
  return deleted;
}

/**
 * Capped list (newest first), stored as a JSON array string. Replaces Redis
 * LPUSH + LTRIM. Legacy Upstash lists are migrated on first read.
 */
export async function kvListPush(key: string, item: unknown, max = 50, options: { strict?: boolean } = {}): Promise<void> {
  const current = await kvListRange(key, 0, max - 1);
  const next = [item, ...current].slice(0, max);
  await kvSet(key, JSON.stringify(next), options);
}

export async function kvListRange(key: string, start = 0, end = 19): Promise<unknown[]> {
  const db = await d1();
  const raw = db ? await kvGet(key) : null;
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(start, end + 1) : [];
    } catch {
      return [];
    }
  }
  // Legacy Redis list (LRANGE) — migrate it into a JSON array in D1.
  if (triedUpstash.has(`list:${key}`) && db) return [];
  triedUpstash.add(`list:${key}`);
  const result = await upstashPipeline([["LRANGE", key, 0, 49]]);
  const items = ((result?.[0] as string[] | null) ?? []).map(s => {
    try { return JSON.parse(s); } catch { return s; }
  });
  if (db && items.length > 0) await kvSet(key, JSON.stringify(items));
  return items.slice(start, end + 1);
}
