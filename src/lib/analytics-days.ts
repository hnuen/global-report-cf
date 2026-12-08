/**
 * Calendar days and hours for visitor reports. A "day" runs midnight to
 * midnight in the reporting time zone (New York by default), so a day picked
 * in the admin calendar matches the admin's own calendar; hours are that
 * zone's clock hours (a daylight-saving day has 23 or 25 of them, and the
 * repeated autumn hour shares one bucket).
 *
 * Pure: shared by the server, the admin page and the tests.
 */

export const DEFAULT_REPORT_TIME_ZONE = "America/New_York";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** A usable IANA time zone name, or the default when the name is empty or unknown. */
export function reportTimeZone(name: string | null | undefined): string {
  const tz = (name ?? "").trim();
  if (!tz) return DEFAULT_REPORT_TIME_ZONE;
  try { formatter(tz); return tz; } catch { return DEFAULT_REPORT_TIME_ZONE; }
}

/** The calendar date (YYYY-MM-DD) and clock hour (0–23) at an instant in a time zone. */
export function zonedParts(ms: number, timeZone: string = DEFAULT_REPORT_TIME_ZONE): { date: string; hour: number } {
  const parts: Record<string, string> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(ms))) parts[p.type] = p.value;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24 };
}

export const zonedDate = (ms: number, timeZone?: string) => zonedParts(ms, timeZone).date;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written YYYY-MM-DD. */
export function isDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** The date n days after (or before, for negative n) a YYYY-MM-DD date. */
export function addDays(date: string, n: number): string {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Not a date: ${date}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n)).toISOString().slice(0, 10);
}

/** The last `days` dates up to and including `today`, oldest first. */
export function datesUpTo(today: string, days: number): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) out.push(addDays(today, -i));
  return out;
}

/** Storage key of one clock hour's visit count: h:YYYY-MM-DDTHH. */
export const hourKey = (date: string, hour: number) => `h:${date}T${String(hour).padStart(2, "0")}`;

/** Twenty-four counts from hour rows keyed h:YYYY-MM-DDTHH. */
export function hoursFromRows(date: string, rows: { day: string; visits: number }[]): number[] {
  const hours = new Array<number>(24).fill(0);
  const prefix = `h:${date}T`;
  for (const r of rows) {
    if (!r.day.startsWith(prefix)) continue;
    const h = Number(r.day.slice(prefix.length));
    if (Number.isInteger(h) && h >= 0 && h < 24) hours[h] += Number(r.visits) || 0;
  }
  return hours;
}

/** Country totals summed from "CC|City" tallies, for days recorded before per-day country counts existed. */
export function countriesFromCities(cities: { code: string; visits: number }[]): { code: string; visits: number }[] {
  const totals = new Map<string, number>();
  for (const c of cities) if (c.code) totals.set(c.code, (totals.get(c.code) ?? 0) + c.visits);
  return [...totals.entries()].map(([code, visits]) => ({ code, visits })).sort((a, b) => b.visits - a.visits || a.code.localeCompare(b.code));
}

/** "2 pm", "12 am" … for a clock hour. */
export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "am" : "pm"}`;
}

/** The busiest hour of a day, or null when nothing was recorded. */
export function busiestHour(hours: number[] | null): { hour: number; visits: number } | null {
  if (!hours) return null;
  let best = -1;
  for (let h = 0; h < hours.length; h++) if (hours[h] > 0 && (best < 0 || hours[h] > hours[best])) best = h;
  return best < 0 ? null : { hour: best, visits: hours[best] };
}

/** "Mon 7 Dec 2026" for a YYYY-MM-DD date, in any viewer's locale settings. */
export function longDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
