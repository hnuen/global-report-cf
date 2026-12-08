/**
 * Visitor analytics — online presence, visit counters, and geo aggregation.
 *
 * Backend-flexible, matching the app's "always runs" storage design: it uses
 * Cloudflare D1 (the current primary, binding ALERT_DB) when available, and
 * falls back to Upstash Redis when D1 isn't bound but Upstash env vars are set.
 * If neither is available it no-ops. Every call fails soft — analytics never
 * throws into a page or API response.
 *
 * Bounded by construction on both backends:
 *   - presence is trimmed to the last PRESENCE_WINDOW_MS on every heartbeat,
 *   - a per-visitor session marker dedupes the 30s beats into one "visit",
 *   - daily counters / per-day uniques / per-day city tallies are pruned to
 *     their retention window (opportunistically on D1, via TTL on Upstash).
 *
 * Days run midnight to midnight New York time (ANALYTICS_TIME_ZONE overrides
 * it) since December 2026; earlier days were UTC. A marker row records the
 * first New York day so reports can say which is which. Alongside each day's
 * visits and uniques, the hour of each visit and the day's countries are kept
 * for CITY_RETAIN_DAYS, so the admin can look at any single day.
 *
 * D1 tables: see migrations/0002_analytics.sql. analytics_visit.day holds
 * 'all', 'YYYY-MM-DD', 'h:YYYY-MM-DDTHH' (one clock hour) and
 * 'tz-since:<zone>' (visits = the first day as YYYYMMDD); analytics_geo.scope
 * holds 'country', 'country:YYYY-MM-DD' and 'city:YYYY-MM-DD'.
 */
import type { D1Database } from "@cloudflare/workers-types";
import { addDays, countriesFromCities, datesUpTo, hourKey, hoursFromRows, reportTimeZone, zonedParts } from "./analytics-days.ts";

const PRESENCE_WINDOW_MS = 60_000;             // "online" = a beat within the last 60s
const SESSION_TTL_S      = 30 * 60;            // one "visit" per visitor per 30 min
const RETAIN_DAYS        = 400;                // ~13 months of daily counters/uniques
const CITY_RETAIN_DAYS   = 90;                 // 90 days of per-day city detail
const CLEANUP_PROB       = 0.03;              // ~3% of D1 heartbeats prune old rows

export interface GeoHint {
  country?: string | null; // ISO-3166 alpha-2, e.g. "US"
  city?: string | null;
  region?: string | null;
}

export interface AnalyticsReport {
  online: number;
  visitsTotal: number;
  daily: { date: string; visits: number; uniques: number }[];
  countries: { code: string; visits: number }[];
  cities: { code: string; city: string; visits: number }[];
  /** Days and hours are this zone's (from tzSince; earlier days are UTC). */
  timeZone: string;
  tzSince: string | null;
  /** Earliest day with visits on record, for the admin calendar. */
  firstDay: string | null;
  backend: string;
  generatedAt: string;
}

/** One calendar day, for the admin day view. */
export interface DayReport {
  date: string;
  today: boolean;
  /** Reading now, only when the day is today. */
  online: number | null;
  visits: number;
  uniques: number;
  previous: { date: string; visits: number; uniques: number };
  lastWeek: { date: string; visits: number };
  /** Visits by clock hour, or null when hour detail wasn't kept for this day. */
  hours: number[] | null;
  countries: { code: string; visits: number }[];
  /** day: counted per day; cities: rebuilt from the day's city tallies (older days); none. */
  countriesSource: "day" | "cities" | "none";
  cities: { code: string; city: string; visits: number }[];
  timeZone: string;
  tzSince: string | null;
  firstDay: string | null;
  /** Hour, country and city detail is kept this many days. */
  detailDays: number;
  backend: string;
  generatedAt: string;
}

// ── shared helpers ───────────────────────────────────────────────────────────

const timeZone = () => reportTimeZone(process.env.ANALYTICS_TIME_ZONE);
const markerKey = (tz: string) => `tz-since:${tz}`;
const markerValue = (date: string) => Number(date.replace(/-/g, ""));
const markerDate = (n: unknown) => {
  const s = String(Number(n) || "");
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null;
};
const cityRow = (name: string, visits: unknown) => {
  const [code, ...rest] = String(name).split("|");
  return { code, city: rest.join("|"), visits: Number(visits) || 0 };
};

/** Sanitize a visitor id to a short, safe token (defend against junk/injection). */
export function cleanVid(raw: unknown): string {
  const s = typeof raw === "string" ? raw : "";
  const v = s.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return v.length >= 8 ? v : "";
}

function normCountry(c?: string | null): string {
  return (c || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
}
function normCity(c?: string | null): string {
  return (c || "").replace(/[|]/g, " ").trim().slice(0, 48);
}

// ── backend selection ────────────────────────────────────────────────────────

async function d1(): Promise<D1Database | null> {
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { env } = await getCloudflareContext({ async: true });
    const db = (env as any)?.ALERT_DB as D1Database | undefined;
    return db ?? null;
  } catch { return null; }
}

function upstashCfg(): { url: string; token: string } | null {
  const url   = process.env.UPSTASH_REDIS_REST_URL  || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

// ── D1 implementation ────────────────────────────────────────────────────────

async function d1Heartbeat(db: D1Database, v: string, geo: GeoHint): Promise<number> {
  const nowMs = Date.now();
  const nowS  = Math.floor(nowMs / 1000);
  const tz    = timeZone();
  const { date, hour } = zonedParts(nowMs, tz);

  await db.batch([
    db.prepare("INSERT INTO analytics_presence(vid,seen_at) VALUES(?1,?2) ON CONFLICT(vid) DO UPDATE SET seen_at=excluded.seen_at").bind(v, nowMs),
    db.prepare("DELETE FROM analytics_presence WHERE seen_at < ?1").bind(nowMs - PRESENCE_WINDOW_MS),
    db.prepare("DELETE FROM analytics_session WHERE expires_at < ?1").bind(nowS),
  ]);

  const onlineRow = await db.prepare("SELECT COUNT(*) AS n FROM analytics_presence").first<{ n: number }>();
  const online = Number(onlineRow?.n) || 0;

  const ins = await db.prepare(
    "INSERT INTO analytics_session(vid,expires_at) VALUES(?1,?2) ON CONFLICT(vid) DO NOTHING",
  ).bind(v, nowS + SESSION_TTL_S).run();
  const newVisit = Number((ins as any)?.meta?.changes ?? 0) > 0;

  if (newVisit) {
    const country = normCountry(geo.country);
    const city    = normCity(geo.city);
    const stmts = [
      db.prepare("INSERT INTO analytics_visit(day,visits) VALUES('all',1) ON CONFLICT(day) DO UPDATE SET visits=visits+1"),
      db.prepare("INSERT INTO analytics_visit(day,visits) VALUES(?1,1) ON CONFLICT(day) DO UPDATE SET visits=visits+1").bind(date),
      db.prepare("INSERT INTO analytics_visit(day,visits) VALUES(?1,1) ON CONFLICT(day) DO UPDATE SET visits=visits+1").bind(hourKey(date, hour)),
      db.prepare("INSERT INTO analytics_visit(day,visits) VALUES(?1,?2) ON CONFLICT(day) DO NOTHING").bind(markerKey(tz), markerValue(date)),
      db.prepare("INSERT INTO analytics_unique(day,vid) VALUES(?1,?2) ON CONFLICT(day,vid) DO NOTHING").bind(date, v),
    ];
    if (country) stmts.push(db.prepare("INSERT INTO analytics_geo(scope,name,visits) VALUES('country',?1,1) ON CONFLICT(scope,name) DO UPDATE SET visits=visits+1").bind(country));
    if (country) stmts.push(db.prepare("INSERT INTO analytics_geo(scope,name,visits) VALUES(?1,?2,1) ON CONFLICT(scope,name) DO UPDATE SET visits=visits+1").bind(`country:${date}`, country));
    if (country && city) stmts.push(db.prepare("INSERT INTO analytics_geo(scope,name,visits) VALUES(?1,?2,1) ON CONFLICT(scope,name) DO UPDATE SET visits=visits+1").bind(`city:${date}`, `${country}|${city}`));
    await db.batch(stmts);
  }

  if (Math.random() < CLEANUP_PROB) await d1Cleanup(db, nowMs);
  return online;
}

async function d1Cleanup(db: D1Database, nowMs: number): Promise<void> {
  const today   = zonedParts(nowMs, timeZone()).date;
  const dayCut  = addDays(today, -RETAIN_DAYS);
  const detailCut = addDays(today, -CITY_RETAIN_DAYS);
  try {
    await db.batch([
      db.prepare("DELETE FROM analytics_unique WHERE day < ?1").bind(dayCut),
      // 'all', 'h:…' and 'tz-since:…' all sort after digits, so only dated rows match here.
      db.prepare("DELETE FROM analytics_visit WHERE day <> 'all' AND day < ?1").bind(dayCut),
      db.prepare("DELETE FROM analytics_visit WHERE day LIKE 'h:%' AND day < ?1").bind(`h:${detailCut}`),
      db.prepare("DELETE FROM analytics_geo WHERE scope LIKE 'city:%' AND scope < ?1").bind(`city:${detailCut}`),
      db.prepare("DELETE FROM analytics_geo WHERE scope LIKE 'country:%' AND scope < ?1").bind(`country:${detailCut}`),
    ]);
  } catch { /* non-fatal */ }
}

async function d1Online(db: D1Database): Promise<number> {
  const now = Date.now();
  await db.prepare("DELETE FROM analytics_presence WHERE seen_at < ?1").bind(now - PRESENCE_WINDOW_MS).run();
  const row = await db.prepare("SELECT COUNT(*) AS n FROM analytics_presence").first<{ n: number }>();
  return Number(row?.n) || 0;
}

function placeholders(n: number, start = 1): string {
  return Array.from({ length: n }, (_, i) => `?${start + i}`).join(",");
}

/** When New York days began, and the earliest day on record. */
async function d1Calendar(db: D1Database, tz: string): Promise<{ tzSince: string | null; firstDay: string | null }> {
  const [marker, first] = await db.batch([
    db.prepare("SELECT visits FROM analytics_visit WHERE day = ?1").bind(markerKey(tz)),
    db.prepare("SELECT MIN(day) AS d FROM analytics_visit WHERE day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'"),
  ]);
  return {
    tzSince: markerDate((marker.results?.[0] as { visits?: number } | undefined)?.visits),
    firstDay: ((first.results?.[0] as { d?: string | null } | undefined)?.d) ?? null,
  };
}

async function d1Report(db: D1Database, days: number): Promise<AnalyticsReport> {
  const now = Date.now();
  const tz = timeZone();
  const dates = datesUpTo(zonedParts(now, tz).date, days);

  const online = await d1Online(db);

  const totalRow = await db.prepare("SELECT visits FROM analytics_visit WHERE day='all'").first<{ visits: number }>();
  const visitsTotal = Number(totalRow?.visits) || 0;

  const visitRows = (await db.prepare(
    `SELECT day, visits FROM analytics_visit WHERE day IN (${placeholders(dates.length)})`,
  ).bind(...dates).all<{ day: string; visits: number }>()).results ?? [];
  const uniqRows = (await db.prepare(
    `SELECT day, COUNT(*) AS n FROM analytics_unique WHERE day IN (${placeholders(dates.length)}) GROUP BY day`,
  ).bind(...dates).all<{ day: string; n: number }>()).results ?? [];
  const vMap = new Map(visitRows.map(r => [r.day, Number(r.visits) || 0]));
  const uMap = new Map(uniqRows.map(r => [r.day, Number(r.n) || 0]));
  const daily = dates.map(date => ({ date, visits: vMap.get(date) ?? 0, uniques: uMap.get(date) ?? 0 }));

  const countryRows = (await db.prepare(
    "SELECT name, visits FROM analytics_geo WHERE scope='country' ORDER BY visits DESC",
  ).all<{ name: string; visits: number }>()).results ?? [];
  const countries = countryRows.map(r => ({ code: r.name, visits: Number(r.visits) || 0 })).filter(c => c.visits > 0);

  const cityScopes = dates.slice(-Math.min(dates.length, CITY_RETAIN_DAYS)).map(d => `city:${d}`);
  let cities: { code: string; city: string; visits: number }[] = [];
  if (cityScopes.length) {
    const cityRows = (await db.prepare(
      `SELECT name, SUM(visits) AS v FROM analytics_geo WHERE scope IN (${placeholders(cityScopes.length)}) GROUP BY name ORDER BY v DESC LIMIT 100`,
    ).bind(...cityScopes).all<{ name: string; v: number }>()).results ?? [];
    cities = cityRows.map(r => cityRow(r.name, r.v)).filter(c => c.visits > 0);
  }

  return { online, visitsTotal, daily, countries, cities, timeZone: tz, ...(await d1Calendar(db, tz)), backend: "cloudflare-d1", generatedAt: new Date(now).toISOString() };
}

async function d1DayReport(db: D1Database, date: string): Promise<DayReport> {
  const now = Date.now();
  const tz = timeZone();
  const today = zonedParts(now, tz).date;
  const previous = addDays(date, -1);
  const lastWeek = addDays(date, -7);
  const [visitsRes, uniqRes, hourRes, countryRes, cityRes] = await db.batch([
    db.prepare("SELECT day, visits FROM analytics_visit WHERE day IN (?1, ?2, ?3)").bind(date, previous, lastWeek),
    db.prepare("SELECT day, COUNT(*) AS n FROM analytics_unique WHERE day IN (?1, ?2) GROUP BY day").bind(date, previous),
    db.prepare("SELECT day, visits FROM analytics_visit WHERE day >= ?1 AND day < ?2").bind(`h:${date}T`, `h:${date}U`),
    db.prepare("SELECT name, visits FROM analytics_geo WHERE scope = ?1 ORDER BY visits DESC, name").bind(`country:${date}`),
    db.prepare("SELECT name, visits FROM analytics_geo WHERE scope = ?1 ORDER BY visits DESC, name LIMIT 100").bind(`city:${date}`),
  ]);
  const visits = new Map((visitsRes.results as { day: string; visits: number }[]).map(r => [r.day, Number(r.visits) || 0]));
  const uniques = new Map((uniqRes.results as { day: string; n: number }[]).map(r => [r.day, Number(r.n) || 0]));
  const calendar = await d1Calendar(db, tz);
  const hourRows = hourRes.results as { day: string; visits: number }[];
  const detailKept = date >= addDays(today, -CITY_RETAIN_DAYS);
  // Hours exist from the first New York day on; a quiet day then is a real row of zeros.
  const hours = hourRows.length ? hoursFromRows(date, hourRows)
    : calendar.tzSince && date >= calendar.tzSince && detailKept ? new Array<number>(24).fill(0) : null;
  const cities = (cityRes.results as { name: string; visits: number }[]).map(r => cityRow(r.name, r.visits)).filter(c => c.visits > 0);
  let countries = (countryRes.results as { name: string; visits: number }[]).map(r => ({ code: r.name, visits: Number(r.visits) || 0 })).filter(c => c.visits > 0);
  let countriesSource: DayReport["countriesSource"] = countries.length ? "day" : "none";
  if (!countries.length && cities.length && !(calendar.tzSince && date >= calendar.tzSince)) {
    countries = countriesFromCities(cities);
    countriesSource = "cities";
  }
  return {
    date, today: date === today, online: date === today ? await d1Online(db) : null,
    visits: visits.get(date) ?? 0, uniques: uniques.get(date) ?? 0,
    previous: { date: previous, visits: visits.get(previous) ?? 0, uniques: uniques.get(previous) ?? 0 },
    lastWeek: { date: lastWeek, visits: visits.get(lastWeek) ?? 0 },
    hours, countries, countriesSource, cities, timeZone: tz, ...calendar, detailDays: CITY_RETAIN_DAYS,
    backend: "cloudflare-d1", generatedAt: new Date(now).toISOString(),
  };
}

// ── Upstash implementation (fallback) ────────────────────────────────────────

async function redis(cfg: { url: string; token: string }, commands: (string | number)[][]): Promise<any[] | null> {
  if (commands.length === 0) return null;
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(commands.map(c => c.map(String))),
    });
    if (!res.ok) return null;
    const data = await res.json() as { result: any }[];
    return data.map(d => d.result);
  } catch { return null; }
}

const RETAIN_S = RETAIN_DAYS * 86_400;
const CITY_RETAIN_S = CITY_RETAIN_DAYS * 86_400;

async function upHeartbeat(cfg: { url: string; token: string }, v: string, geo: GeoHint): Promise<number> {
  const now = Date.now();
  const r1 = await redis(cfg, [
    ["ZADD", "presence:z", now, v],
    ["ZREMRANGEBYSCORE", "presence:z", 0, now - PRESENCE_WINDOW_MS],
    ["ZCARD", "presence:z"],
    ["EXPIRE", "presence:z", 300],
    ["SET", `sess:${v}`, "1", "NX", "EX", SESSION_TTL_S],
  ]);
  if (!r1) return 0;
  const online = Number(r1[2]) || 0;
  if (r1[4] === "OK" || r1[4] === "ok") {
    const tz = timeZone();
    const { date, hour } = zonedParts(now, tz);
    const cmds: (string | number)[][] = [
      ["INCR", "stats:visits:total"],
      ["INCR", `stats:visits:${date}`],
      ["EXPIRE", `stats:visits:${date}`, RETAIN_S],
      ["INCR", `stats:visits:${hourKey(date, hour)}`],
      ["EXPIRE", `stats:visits:${hourKey(date, hour)}`, CITY_RETAIN_S],
      ["SET", `stats:${markerKey(tz)}`, markerValue(date), "NX"],
      ["PFADD", `stats:uv:${date}`, v],
      ["EXPIRE", `stats:uv:${date}`, RETAIN_S],
    ];
    const country = normCountry(geo.country);
    if (country) {
      cmds.push(["HINCRBY", "stats:geo:country", country, 1]);
      cmds.push(["HINCRBY", `stats:geo:country:${date}`, country, 1]);
      cmds.push(["EXPIRE", `stats:geo:country:${date}`, CITY_RETAIN_S]);
    }
    const city = normCity(geo.city);
    if (country && city) {
      cmds.push(["HINCRBY", `stats:geo:city:${date}`, `${country}|${city}`, 1]);
      cmds.push(["EXPIRE", `stats:geo:city:${date}`, CITY_RETAIN_S]);
    }
    await redis(cfg, cmds);
  }
  return online;
}

async function upOnline(cfg: { url: string; token: string }): Promise<number> {
  const now = Date.now();
  const r = await redis(cfg, [
    ["ZREMRANGEBYSCORE", "presence:z", 0, now - PRESENCE_WINDOW_MS],
    ["ZCARD", "presence:z"],
  ]);
  return r ? (Number(r[1]) || 0) : 0;
}

function hashPairs(flat: any): [string, any][] {
  if (!flat) return [];
  if (Array.isArray(flat)) {
    const out: [string, any][] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) out.push([String(flat[i]), flat[i + 1]]);
    return out;
  }
  if (typeof flat === "object") return Object.entries(flat);
  return [];
}

async function upReport(cfg: { url: string; token: string }, days: number): Promise<AnalyticsReport> {
  const now = Date.now();
  const tz = timeZone();
  const dates = datesUpTo(zonedParts(now, tz).date, days);
  const base: (string | number)[][] = [
    ["ZREMRANGEBYSCORE", "presence:z", 0, now - PRESENCE_WINDOW_MS],
    ["ZCARD", "presence:z"],
    ["GET", "stats:visits:total"],
    ["HGETALL", "stats:geo:country"],
  ];
  for (const d of dates) base.push(["GET", `stats:visits:${d}`]);
  for (const d of dates) base.push(["PFCOUNT", `stats:uv:${d}`]);
  const r = await redis(cfg, base);
  const empty: AnalyticsReport = { online: 0, visitsTotal: 0, daily: [], countries: [], cities: [], timeZone: tz, tzSince: null, firstDay: null, backend: "upstash", generatedAt: new Date(now).toISOString() };
  if (!r) return empty;

  const online = Number(r[1]) || 0;
  const visitsTotal = Number(r[2]) || 0;
  const visitsArr = r.slice(4, 4 + dates.length).map(x => Number(x) || 0);
  const uvArr = r.slice(4 + dates.length, 4 + 2 * dates.length).map(x => Number(x) || 0);
  const daily = dates.map((date, i) => ({ date, visits: visitsArr[i], uniques: uvArr[i] }));
  const countries = hashPairs(r[3]).map(([code, n]) => ({ code, visits: Number(n) || 0 })).filter(c => c.visits > 0).sort((a, b) => b.visits - a.visits);

  const cityDays = dates.slice(-Math.min(dates.length, CITY_RETAIN_DAYS));
  const rc = await redis(cfg, cityDays.map(d => ["HGETALL", `stats:geo:city:${d}`]));
  const totals = new Map<string, number>();
  if (rc) for (const flat of rc) for (const [f, n] of hashPairs(flat)) totals.set(f, (totals.get(f) || 0) + (Number(n) || 0));
  const cities = Array.from(totals.entries()).map(([f, visits]) => cityRow(f, visits))
    .filter(c => c.visits > 0).sort((a, b) => b.visits - a.visits).slice(0, 100);
  const marker = await redis(cfg, [["GET", `stats:${markerKey(tz)}`]]);

  return { online, visitsTotal, daily, countries, cities, timeZone: tz, tzSince: markerDate(marker?.[0]), firstDay: null, backend: "upstash", generatedAt: new Date(now).toISOString() };
}

async function upDayReport(cfg: { url: string; token: string }, date: string): Promise<DayReport> {
  const now = Date.now();
  const tz = timeZone();
  const today = zonedParts(now, tz).date;
  const previous = addDays(date, -1);
  const lastWeek = addDays(date, -7);
  const hourKeys = Array.from({ length: 24 }, (_, h) => hourKey(date, h));
  const r = await redis(cfg, [
    ["GET", `stats:visits:${date}`], ["GET", `stats:visits:${previous}`], ["GET", `stats:visits:${lastWeek}`],
    ["PFCOUNT", `stats:uv:${date}`], ["PFCOUNT", `stats:uv:${previous}`],
    ["HGETALL", `stats:geo:country:${date}`], ["HGETALL", `stats:geo:city:${date}`], ["GET", `stats:${markerKey(tz)}`],
    ...hourKeys.map(k => ["GET", `stats:visits:${k}`]),
  ]) ?? [];
  const n = (i: number) => Number(r[i]) || 0;
  const tzSince = markerDate(r[7]);
  const hourCounts = hourKeys.map((_, h) => n(8 + h));
  const detailKept = date >= addDays(today, -CITY_RETAIN_DAYS);
  const hours = hourCounts.some(x => x > 0) || (tzSince && date >= tzSince && detailKept) ? hourCounts : null;
  const cities = hashPairs(r[6]).map(([f, v]) => cityRow(f, v)).filter(c => c.visits > 0).sort((a, b) => b.visits - a.visits).slice(0, 100);
  let countries = hashPairs(r[5]).map(([code, v]) => ({ code, visits: Number(v) || 0 })).filter(c => c.visits > 0).sort((a, b) => b.visits - a.visits);
  let countriesSource: DayReport["countriesSource"] = countries.length ? "day" : "none";
  if (!countries.length && cities.length && !(tzSince && date >= tzSince)) { countries = countriesFromCities(cities); countriesSource = "cities"; }
  return {
    date, today: date === today, online: date === today ? await upOnline(cfg) : null,
    visits: n(0), uniques: n(3),
    previous: { date: previous, visits: n(1), uniques: n(4) },
    lastWeek: { date: lastWeek, visits: n(2) },
    hours, countries, countriesSource, cities, timeZone: tz, tzSince, firstDay: null, detailDays: CITY_RETAIN_DAYS,
    backend: "upstash", generatedAt: new Date(now).toISOString(),
  };
}

// ── public API (backend-flexible, fail-soft) ─────────────────────────────────

/** Heartbeat: record presence + count a visit once per session + tally geo. Returns online count. */
export async function heartbeat(vid: string, geo: GeoHint): Promise<{ online: number }> {
  const v = cleanVid(vid);
  if (!v) return { online: 0 };
  try {
    const db = await d1();
    if (db) return { online: await d1Heartbeat(db, v, geo) };
    const cfg = upstashCfg();
    if (cfg) return { online: await upHeartbeat(cfg, v, geo) };
  } catch { /* fail soft */ }
  return { online: 0 };
}

/** Current online count only (public badge / GET). */
export async function onlineCount(): Promise<number> {
  try {
    const db = await d1();
    if (db) return await d1Online(db);
    const cfg = upstashCfg();
    if (cfg) return await upOnline(cfg);
  } catch { /* fail soft */ }
  return 0;
}

/** Full report for the admin dashboard. */
export async function getReport(days = 30): Promise<AnalyticsReport> {
  try {
    const db = await d1();
    if (db) return await d1Report(db, days);
    const cfg = upstashCfg();
    if (cfg) return await upReport(cfg, days);
  } catch { /* fail soft */ }
  return { online: 0, visitsTotal: 0, daily: [], countries: [], cities: [], timeZone: timeZone(), tzSince: null, firstDay: null, backend: "none", generatedAt: new Date().toISOString() };
}

/** One calendar day (YYYY-MM-DD in the reporting time zone) for the admin day view. */
export async function getDayReport(date: string): Promise<DayReport> {
  try {
    const db = await d1();
    if (db) return await d1DayReport(db, date);
    const cfg = upstashCfg();
    if (cfg) return await upDayReport(cfg, date);
  } catch { /* fail soft */ }
  const tz = timeZone();
  return {
    date, today: date === zonedParts(Date.now(), tz).date, online: null, visits: 0, uniques: 0,
    previous: { date: addDays(date, -1), visits: 0, uniques: 0 }, lastWeek: { date: addDays(date, -7), visits: 0 },
    hours: null, countries: [], countriesSource: "none", cities: [], timeZone: tz, tzSince: null, firstDay: null,
    detailDays: CITY_RETAIN_DAYS, backend: "none", generatedAt: new Date().toISOString(),
  };
}
