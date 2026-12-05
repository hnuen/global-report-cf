"use client";
import { useCallback, useEffect, useState } from "react";
import type { SectionProps } from "../page";
import { adminFetch, Card, Empty, flag, fmtInt, Metrics, Notice, PageHeader, Spinner, TabPanel, Tabs, timeAgo } from "../_ui";

interface Report {
  online: number; visitsTotal: number;
  daily: { date: string; visits: number; uniques: number }[];
  countries: { code: string; visits: number }[];
  cities: { code: string; city: string; visits: number }[];
  backend?: string; generatedAt: string;
}

const RANGES = [7, 30, 90];
const countryName = (code: string) => {
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code; } catch { return code; }
};
const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export default function VisitorsSection({ secret, onError, tab, setTab }: SectionProps) {
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (d: number) => {
    setLoading(true); setError(null);
    try { setReport(await adminFetch<Report>(secret, `/api/admin/analytics?days=${d}`)); }
    catch (e) { setError(onError(e)); }
    finally { setLoading(false); }
  }, [secret, onError]);
  useEffect(() => { load(days); }, [load, days]);

  const daily = report?.daily ?? [];
  const visits = daily.reduce((n, d) => n + d.visits, 0);
  const avgUniques = daily.length ? Math.round(daily.reduce((n, d) => n + d.uniques, 0) / daily.length) : 0;
  const peak = daily.reduce((best, d) => (d.visits > (best?.visits ?? -1) ? d : best), daily[0]);
  const maxVisits = Math.max(1, ...daily.map(d => d.visits));
  const countryTotal = Math.max(1, (report?.countries ?? []).reduce((n, c) => n + c.visits, 0));
  const cityMax = Math.max(1, ...(report?.cities ?? []).map(c => c.visits));
  const active = ["traffic", "countries", "cities"].includes(tab) ? tab : "traffic";

  return (
    <>
      <PageHeader eyebrow="Monitor" title="Visitors"
        description={<>Anonymous, aggregate counts — no cookies and no stored IP addresses (see <a href="/privacy" target="_blank" rel="noreferrer">/privacy</a>). Your own visits to this admin aren&apos;t counted.</>}
        actions={<>
          <div className="adm-seg" role="group" aria-label="Date range">
            {RANGES.map(r => <button key={r} aria-pressed={days === r} onClick={() => setDays(r)}>{r} days</button>)}
          </div>
          <button className="adm-btn adm-btn--secondary" onClick={() => load(days)} disabled={loading}>{loading ? <Spinner /> : "Reload"}</button>
        </>} />
      {error && <Notice tone="bad">{error}</Notice>}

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
      <Card title="Daily visits" description="A visit is one browser session (30 minutes). Days are UTC."
        actions={<div className="adm-legend"><span><i style={{ background: "var(--accent)" }} />Visits</span><span><i style={{ background: "#9bb8f8" }} />Unique visitors</span></div>}>
        {!report ? <Empty><Spinner /></Empty> : visits === 0 ? <Empty>No visits recorded in this period yet.</Empty> : (
          <>
            <div className="adm-chart" role="img" aria-label={`Daily visits for the last ${days} days`}>
              {daily.map(d => (
                <div key={d.date} className="adm-chart-col" title={`${shortDate(d.date)}: ${d.visits} visits, ${d.uniques} unique`}>
                  <span style={{ height: `${(d.visits / maxVisits) * 100}%`, minHeight: d.visits ? 2 : 0 }} />
                  <span className="u" style={{ height: `${(d.uniques / maxVisits) * 100}%` }} />
                </div>
              ))}
            </div>
            <div className="adm-chart-axis"><span>{shortDate(daily[0].date)}</span><span>{shortDate(daily[daily.length - 1].date)}</span></div>
          </>
        )}
      </Card>
      )}

      {active === "countries" && (
        <Card flush title="Countries" description="All time.">
          {!report ? <Empty><Spinner /></Empty> : report.countries.length === 0 ? <Empty>No data yet.</Empty> : (
            <table>
              <thead><tr><th>Country</th><th className="num">Visits</th><th className="num">Share</th><th style={{ width: "30%" }} /></tr></thead>
              <tbody>
                {report.countries.slice(0, 50).map(c => (
                  <tr key={c.code}>
                    <td>{flag(c.code)}&nbsp; {countryName(c.code)}</td>
                    <td className="num">{fmtInt(c.visits)}</td>
                    <td className="num">{Math.round((c.visits / countryTotal) * 100)}%</td>
                    <td><div className="adm-bar"><span style={{ width: `${(c.visits / countryTotal) * 100}%` }} /></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
      {active === "cities" && (
        <Card flush title="Cities" description={`Last ${days} days, approximate.`}>
          {!report ? <Empty><Spinner /></Empty> : report.cities.length === 0 ? <Empty>No data yet.</Empty> : (
            <table>
              <thead><tr><th>City</th><th className="num">Visits</th><th style={{ width: "35%" }} /></tr></thead>
              <tbody>
                {report.cities.slice(0, 50).map(c => (
                  <tr key={`${c.code}|${c.city}`}>
                    <td>{flag(c.code)}&nbsp; {c.city}</td>
                    <td className="num">{fmtInt(c.visits)}</td>
                    <td><div className="adm-bar"><span style={{ width: `${(c.visits / cityMax) * 100}%` }} /></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
      </TabPanel>

      <p className="adm-muted" style={{ marginTop: 20 }}>
        For page views, referrers and browsers, see Cloudflare Web Analytics in your Cloudflare dashboard (Analytics &amp; Logs → Web Analytics).
      </p>
    </>
  );
}
