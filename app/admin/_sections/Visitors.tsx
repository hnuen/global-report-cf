"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { SectionProps } from "../page";
import { adminFetch, Card, Empty, flag, fmtInt, Metrics, Notice, PageHeader, Spinner, TabPanel, Tabs, timeAgo } from "../_ui";
import { addDays, busiestHour, DEFAULT_REPORT_TIME_ZONE, hourLabel, isDate, longDate, zonedDate } from "@/src/lib/analytics-days";

interface Report {
  online: number; visitsTotal: number;
  daily: { date: string; visits: number; uniques: number }[];
  countries: { code: string; visits: number }[];
  cities: { code: string; city: string; visits: number }[];
  timeZone?: string; tzSince?: string | null; firstDay?: string | null;
  backend?: string; generatedAt: string;
}

interface DayReport {
  date: string; today: boolean; online: number | null; visits: number; uniques: number;
  previous: { date: string; visits: number; uniques: number };
  lastWeek: { date: string; visits: number };
  hours: number[] | null;
  countries: { code: string; visits: number }[]; countriesSource: "day" | "cities" | "none";
  cities: { code: string; city: string; visits: number }[];
  timeZone: string; tzSince: string | null; firstDay: string | null; detailDays: number; generatedAt: string;
}

type View = { kind: "range"; days: number } | { kind: "day"; date: string };

const RANGES = [7, 30, 90];
const ZONE_LABELS: Record<string, string> = { "America/New_York": "New York time", UTC: "UTC" };
const zoneLabel = (tz: string) => ZONE_LABELS[tz] ?? tz.replace(/_/g, " ");
const countryName = (code: string) => {
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code; } catch { return code; }
};
const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const plainButton = { border: 0, background: "none", padding: 0, cursor: "pointer", font: "inherit" } as const;

function change(now: number, before: number): string {
  if (!before) return now ? "none the day before" : "";
  const pct = Math.round(((now - before) / before) * 100);
  return `${pct > 0 ? "+" : ""}${pct}% vs ${fmtInt(before)} the day before`;
}

/** How days are counted, including the switch from UTC days. */
function zoneNote(tz: string, tzSince: string | null | undefined): string {
  return tzSince
    ? `Days run midnight to midnight ${zoneLabel(tz)} from ${longDate(tzSince)}; earlier days ran midnight to midnight UTC.`
    : `Days run midnight to midnight ${zoneLabel(tz)} once the next visit is recorded; earlier days ran midnight to midnight UTC.`;
}

export default function VisitorsSection({ secret, onError, tab, setTab }: SectionProps) {
  const [view, setView] = useState<View>({ kind: "range", days: 30 });
  const [report, setReport] = useState<Report | null>(null);
  const [day, setDay] = useState<DayReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (v: View) => {
    setLoading(true); setError(null);
    try {
      if (v.kind === "range") setReport(await adminFetch<Report>(secret, `/api/admin/analytics?days=${v.days}`));
      else setDay(await adminFetch<DayReport>(secret, `/api/admin/analytics?day=${v.date}`));
    } catch (e) { setError(onError(e)); }
    finally { setLoading(false); }
  }, [secret, onError]);
  useEffect(() => { void load(view); }, [load, view]);

  const tz = day?.timeZone ?? report?.timeZone ?? DEFAULT_REPORT_TIME_ZONE;
  const today = zonedDate(Date.now(), tz);
  const firstDay = day?.firstDay ?? report?.firstDay ?? null;
  const tzSince = day?.tzSince ?? report?.tzSince ?? null;
  const openDay = (date: string) => {
    if (!isDate(date) || date > today) return;
    setDay(d => (d && d.date === date ? d : null));
    setView({ kind: "day", date });
    if (tab !== "traffic") setTab("traffic");
  };
  const active = ["traffic", "countries", "cities"].includes(tab) ? tab : "traffic";
  const dayView = view.kind === "day";

  const picker = (
    <div style={{ display: "flex", gap: 6, alignItems: "center" }} role="group" aria-label="Pick a day">
      {dayView && <button className="adm-btn adm-btn--secondary adm-btn--small" aria-label="Previous day" title="Previous day"
        disabled={!!firstDay && view.date <= firstDay} onClick={() => openDay(addDays(view.date, -1))}>‹</button>}
      <input type="date" aria-label="Day" value={dayView ? view.date : ""} min={firstDay ?? undefined} max={today}
        onChange={e => openDay(e.target.value)} style={{ width: "auto" }} />
      {dayView && <button className="adm-btn adm-btn--secondary adm-btn--small" aria-label="Next day" title="Next day"
        disabled={view.date >= today} onClick={() => openDay(addDays(view.date, 1))}>›</button>}
      <button className="adm-btn adm-btn--secondary adm-btn--small" aria-pressed={dayView && view.date === today} onClick={() => openDay(today)}>Today</button>
    </div>
  );

  return (
    <>
      <PageHeader eyebrow="Monitor" title="Visitors"
        description={<>Anonymous, aggregate counts — no cookies and no stored IP addresses (see <a href="/privacy" target="_blank" rel="noreferrer">/privacy</a>). Your own visits to this admin aren&apos;t counted.</>}
        actions={<>
          <div className="adm-seg" role="group" aria-label="Date range">
            {RANGES.map(r => <button key={r} aria-pressed={!dayView && view.days === r} onClick={() => setView({ kind: "range", days: r })}>{r} days</button>)}
          </div>
          {picker}
          <button className="adm-btn adm-btn--secondary" onClick={() => load(view)} disabled={loading}>{loading ? <Spinner /> : "Reload"}</button>
        </>} />
      {error && <Notice tone="bad">{error}</Notice>}
      {dayView ? <DayView view={view} day={day} active={active} setTab={setTab} openRange={() => { setView({ kind: "range", days: 30 }); setTab("traffic"); }} />
        : <RangeView days={view.days} report={report} active={active} setTab={setTab} openDay={openDay} />}
      <p className="adm-muted" style={{ marginTop: 20 }}>
        {zoneNote(tz, tzSince)} For page views, referrers and browsers, see Cloudflare Web Analytics in your Cloudflare dashboard (Analytics &amp; Logs → Web Analytics).
      </p>
    </>
  );
}

// ── Range: the last 7, 30 or 90 days ─────────────────────────────────────────

function RangeView({ days, report, active, setTab, openDay }: { days: number; report: Report | null; active: string; setTab: (t: string) => void; openDay: (date: string) => void }) {
  const daily = report?.daily ?? [];
  const visits = daily.reduce((n, d) => n + d.visits, 0);
  const avgUniques = daily.length ? Math.round(daily.reduce((n, d) => n + d.uniques, 0) / daily.length) : 0;
  const peak = daily.reduce((best, d) => (d.visits > (best?.visits ?? -1) ? d : best), daily[0]);
  const maxVisits = Math.max(1, ...daily.map(d => d.visits));
  return (
    <>
      <Metrics items={[
        { label: "Reading now", value: fmtInt(report?.online), hint: "active in the last minute" },
        { label: `Visits · ${days} days`, value: fmtInt(report ? visits : null), hint: peak?.visits ? `peak ${fmtInt(peak.visits)} on ${shortDate(peak.date)}` : undefined },
        { label: "Unique visitors / day", value: fmtInt(report ? avgUniques : null), hint: "average" },
        { label: "All-time visits", value: fmtInt(report?.visitsTotal), hint: report ? `updated ${timeAgo(report.generatedAt)}` : undefined },
      ]} />
      <Tabs label="Visitors" active={active} onChange={setTab} tabs={[
        { key: "traffic", label: "Traffic" },
        { key: "countries", label: "Countries", count: report ? report.countries.length : null },
        { key: "cities", label: "Cities", count: report ? report.cities.length : null },
      ]} />
      <TabPanel tab={active}>
        {active === "traffic" && (
          <Card title="Daily visits" description="A visit is one browser session (30 minutes). Click a day to see it hour by hour."
            actions={<div className="adm-legend"><span><i style={{ background: "var(--accent)" }} />Visits</span><span><i style={{ background: "#9bb8f8" }} />Unique visitors</span></div>}>
            {!report ? <Empty><Spinner /></Empty> : visits === 0 ? <Empty>No visits recorded in this period yet.</Empty> : (
              <>
                <div className="adm-chart" role="group" aria-label={`Daily visits for the last ${days} days`}>
                  {daily.map(d => (
                    <button key={d.date} type="button" className="adm-chart-col" style={plainButton} onClick={() => openDay(d.date)}
                      title={`${shortDate(d.date)}: ${d.visits} visits, ${d.uniques} unique. Click for the day.`} aria-label={`${longDate(d.date)}: ${d.visits} visits`}>
                      <span style={{ height: `${(d.visits / maxVisits) * 100}%`, minHeight: d.visits ? 2 : 0 }} />
                      <span className="u" style={{ height: `${(d.uniques / maxVisits) * 100}%` }} />
                    </button>
                  ))}
                </div>
                <div className="adm-chart-axis"><span>{shortDate(daily[0].date)}</span><span>{shortDate(daily[daily.length - 1].date)}</span></div>
              </>
            )}
          </Card>
        )}
        {active === "countries" && <CountryTable title="Countries" description="All time." rows={report?.countries} />}
        {active === "cities" && <CityTable title="Cities" description={`Last ${days} days, approximate.`} rows={report?.cities} />}
      </TabPanel>
    </>
  );
}

// ── One day ──────────────────────────────────────────────────────────────────

function DayView({ view, day, active, setTab, openRange }: { view: { date: string }; day: DayReport | null; active: string; setTab: (t: string) => void; openRange: () => void }) {
  const ready = day && day.date === view.date ? day : null;
  const busy = busiestHour(ready?.hours ?? null);
  const maxHour = Math.max(1, ...(ready?.hours ?? [0]));
  const label = longDate(view.date);
  const oldDetail = (what: string) => ready && ready.date < addDays(zonedDate(Date.now(), ready.timeZone), -ready.detailDays)
    ? `${what} are kept for ${ready.detailDays} days.` : `No ${what.toLowerCase()} recorded on this day.`;
  return (
    <>
      <p style={{ margin: "0 0 12px", display: "flex", gap: 12, alignItems: "baseline", flexWrap: "wrap" }}>
        <strong style={{ fontSize: 17 }}>{label}</strong>
        <span className="adm-muted">{ready ? zoneLabel(ready.timeZone) : ""}{ready?.today ? " · today so far" : ""}</span>
        <button style={{ ...plainButton, color: "var(--accent)", textDecoration: "underline", textUnderlineOffset: 2 }} onClick={openRange}>Back to the last 30 days</button>
      </p>
      <Metrics items={[
        { label: "Visits", value: fmtInt(ready?.visits), hint: ready ? change(ready.visits, ready.previous.visits) : undefined },
        { label: "Unique visitors", value: fmtInt(ready?.uniques), hint: ready ? (ready.previous.uniques ? `${fmtInt(ready.previous.uniques)} the day before` : "") : undefined },
        { label: "Busiest hour", value: ready ? (busy ? hourLabel(busy.hour) : "—") : null, hint: ready ? (busy ? `${fmtInt(busy.visits)} visits from ${hourLabel(busy.hour)} to ${hourLabel(busy.hour + 1)}` : ready.hours ? "no visits" : "no hour detail for this day") : undefined },
        ready?.today
          ? { label: "Reading now", value: fmtInt(ready.online), hint: "active in the last minute" }
          : { label: "Same day last week", value: fmtInt(ready?.lastWeek.visits), hint: ready ? `visits on ${longDate(ready.lastWeek.date)}` : undefined },
      ]} />
      <Tabs label="Visitors on this day" active={active} onChange={setTab} tabs={[
        { key: "traffic", label: "By hour" },
        { key: "countries", label: "Countries", count: ready ? ready.countries.length : null },
        { key: "cities", label: "Cities", count: ready ? ready.cities.length : null },
      ]} />
      <TabPanel tab={active}>
        {active === "traffic" && (
          <Card title="Visits by hour" description={ready ? `${zoneLabel(ready.timeZone)}. Each visit counts in the hour it starts.` : undefined}>
            {!ready ? <Empty><Spinner /></Empty>
              : !ready.hours ? <Empty>{ready.visits ? `${fmtInt(ready.visits)} visits on this day, but no hour-by-hour detail: ` : ""}hour detail {ready.tzSince ? `starts on ${longDate(ready.tzSince)}` : "starts with the next visit"} and is kept for {ready.detailDays} days.</Empty>
              : ready.visits === 0 && !busy ? <Empty>No visits recorded on this day{ready.today ? " yet" : ""}.</Empty>
              : <HourChart hours={ready.hours} max={maxHour} />}
          </Card>
        )}
        {active === "countries" && (
          <CountryTable title="Countries" rows={ready?.countries}
            description={ready?.countriesSource === "cities" ? "Rebuilt from this day's city counts (countries weren't counted per day before this update)." : label}
            empty={ready ? oldDetail("Countries") : undefined} />
        )}
        {active === "cities" && <CityTable title="Cities" description={`${label}, approximate.`} rows={ready?.cities} empty={ready ? oldDetail("Cities") : undefined} />}
      </TabPanel>
    </>
  );
}

function HourChart({ hours, max }: { hours: number[]; max: number }) {
  return (
    <>
      <div className="adm-chart" role="img" aria-label={`Visits by hour: ${hours.map((n, h) => `${hourLabel(h)} ${n}`).join(", ")}`}>
        {hours.map((n, h) => (
          <div key={h} className="adm-chart-col" title={`${hourLabel(h)} to ${hourLabel(h + 1)}: ${n} visit${n === 1 ? "" : "s"}`}>
            <span style={{ height: `${(n / max) * 100}%`, minHeight: n ? 2 : 0 }} />
          </div>
        ))}
      </div>
      <div className="adm-chart-axis" style={{ display: "grid", gridTemplateColumns: "repeat(24, 1fr)" }}>
        {hours.map((_, h) => <span key={h} style={{ textAlign: "left", whiteSpace: "nowrap" }}>{h % 6 === 0 ? hourLabel(h) : ""}</span>)}
      </div>
    </>
  );
}

// ── Tables ───────────────────────────────────────────────────────────────────

function CountryTable({ title, description, rows, empty }: { title: string; description: ReactNode; rows: { code: string; visits: number }[] | undefined; empty?: string }) {
  const total = Math.max(1, (rows ?? []).reduce((n, c) => n + c.visits, 0));
  return (
    <Card flush title={title} description={description}>
      {!rows ? <Empty><Spinner /></Empty> : rows.length === 0 ? <Empty>{empty ?? "No data yet."}</Empty> : (
        <table>
          <thead><tr><th>Country</th><th className="num">Visits</th><th className="num">Share</th><th style={{ width: "30%" }} /></tr></thead>
          <tbody>
            {rows.slice(0, 50).map(c => (
              <tr key={c.code}>
                <td>{flag(c.code)}&nbsp; {countryName(c.code)}</td>
                <td className="num">{fmtInt(c.visits)}</td>
                <td className="num">{Math.round((c.visits / total) * 100)}%</td>
                <td><div className="adm-bar"><span style={{ width: `${(c.visits / total) * 100}%` }} /></div></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function CityTable({ title, description, rows, empty }: { title: string; description: ReactNode; rows: { code: string; city: string; visits: number }[] | undefined; empty?: string }) {
  const max = Math.max(1, ...(rows ?? []).map(c => c.visits));
  return (
    <Card flush title={title} description={description}>
      {!rows ? <Empty><Spinner /></Empty> : rows.length === 0 ? <Empty>{empty ?? "No data yet."}</Empty> : (
        <table>
          <thead><tr><th>City</th><th className="num">Visits</th><th style={{ width: "35%" }} /></tr></thead>
          <tbody>
            {rows.slice(0, 50).map(c => (
              <tr key={`${c.code}|${c.city}`}>
                <td>{flag(c.code)}&nbsp; {c.city}</td>
                <td className="num">{fmtInt(c.visits)}</td>
                <td><div className="adm-bar"><span style={{ width: `${(c.visits / max) * 100}%` }} /></div></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
