"use client";
import { Fragment, useCallback, useEffect, useState } from "react";
import type { SectionProps } from "../page";
import { adminFetch, Badge, Card, Empty, fmtEastern, fmtInt, Metrics, Notice, PageHeader, Spinner, TabPanel, Tabs, timeAgo } from "../_ui";
// @ts-ignore — plain JS module shared with the cron Worker
import { nextRuns, describeSchedule } from "../../../cron-worker/src/schedule.js";

const SECTION_LABELS: Record<string, string> = {
  sanctions: "Sanctions", economics: "Economics", regions: "Regions", occ: "OCC", penalties: "Penalties", bis: "BIS / Export",
};
const REPO = "hnuen/global-report-cf";

interface NewsPayload { lastUpdated?: string; lastUpdatedIso?: string; articles?: { section: string; date?: string }[] }
interface Report { online: number; visitsTotal: number; daily: { date: string; visits: number; uniques: number }[] }
interface Run { id: number; name: string; event: string; status: string; conclusion: string | null; created_at: string; html_url: string; run_started_at?: string; updated_at: string }

export default function Overview({ secret, onError, go, tab, setTab }: SectionProps) {
  const [news, setNews] = useState<NewsPayload | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [subs, setSubs] = useState<{ status: string }[] | null>(null);
  const [schedule, setSchedule] = useState<any>(null);
  const [settings, setSettings] = useState<any>(null);
  const [health, setHealth] = useState<any>(null);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState<{ tone: "good" | "bad"; text: string } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const publicJson = (url: string) => fetch(url, { cache: "no-store" }).then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)));
    const results = await Promise.allSettled([
      publicJson("/api/news"),
      adminFetch<Report>(secret, "/api/admin/analytics?days=7"),
      adminFetch<{ subscribers: { status: string }[] }>(secret, "/api/admin/subscribers"),
      adminFetch<{ schedule: any }>(secret, "/api/admin/monitor-schedule"),
      adminFetch<{ settings: any }>(secret, "/api/admin/alert-settings"),
      publicJson("/api/health"),
    ]);
    const [n, r, s, sc, st, h] = results;
    if (n.status === "fulfilled") setNews(n.value);
    if (r.status === "fulfilled") setReport(r.value);
    if (s.status === "fulfilled") setSubs(s.value.subscribers);
    if (sc.status === "fulfilled") setSchedule(sc.value.schedule);
    if (st.status === "fulfilled") setSettings(st.value.settings);
    if (h.status === "fulfilled") setHealth(h.value);
    const firstFailure = results.find(x => x.status === "rejected") as PromiseRejectedResult | undefined;
    if (firstFailure) setError(onError(firstFailure.reason));

    // Public GitHub API (repo is public); 60 requests/hour per IP without a token.
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/actions/runs?per_page=12`, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 403 ? "GitHub rate limit reached — try again later" : `GitHub HTTP ${res.status}`);
      const data = await res.json();
      setRuns(data.workflow_runs ?? []);
      setRunsError(null);
    } catch (e) {
      setRunsError(e instanceof Error ? e.message : String(e));
    }
  }, [secret, onError]);

  useEffect(() => { load(); }, [load]);

  async function refreshNow() {
    setRefreshing(true); setRefreshMsg(null);
    try {
      const [fast, full] = await Promise.allSettled([
        fetch("/api/trigger-refresh", { method: "POST" }).then(r => r.json()),
        fetch("/api/trigger-github-refresh", { method: "POST" }).then(r => r.json()),
      ]);
      const fastOk = fast.status === "fulfilled" && fast.value?.ok;
      const fullOk = full.status === "fulfilled" && full.value?.ok;
      const reason = [fast, full].map(x => x.status === "fulfilled" ? x.value?.error : String(x.reason)).filter(Boolean)[0];
      setRefreshMsg(fastOk || fullOk
        ? { tone: "good", text: `Refresh started${fullOk ? " — the full briefing updates in about 2–3 minutes" : ""}.` }
        : { tone: "bad", text: reason ?? "Refresh could not be started." });
      setTimeout(load, 4000);
    } finally {
      setRefreshing(false);
    }
  }

  const today = report?.daily?.[report.daily.length - 1];
  const sections = (news?.articles ?? []).reduce<Record<string, number>>((acc, a) => { acc[a.section] = (acc[a.section] ?? 0) + 1; return acc; }, {});
  const pending = subs?.filter(s => s.status === "pending_approval").length ?? 0;
  const approved = subs?.filter(s => s.status === "approved").length ?? 0;
  const ageMin = news?.lastUpdatedIso ? (Date.now() - Date.parse(news.lastUpdatedIso)) / 60000 : null;
  const upcoming = schedule ? nextRuns(schedule, Date.now(), 3) : [];
  const storageOk = health?.storage?.some((s: any) => s.id === "cloudflare-d1" && s.healthy);
  const channels = (health?.notifiers ?? []).filter((n: any) => n.configured).map((n: any) => n.name);
  const failedRuns = (runs ?? []).filter(r => r.conclusion === "failure").length;
  const active = ["summary", "briefing", "runs"].includes(tab) ? tab : "summary";

  return (
    <>
      <PageHeader
        eyebrow="sanctionnews.com"
        title="Overview"
        description="How the site is doing right now: freshness, readers, alerts and automation."
        actions={<>
          <button className="adm-btn adm-btn--secondary" onClick={load}>Reload</button>
          <button className="adm-btn" onClick={refreshNow} disabled={refreshing}>{refreshing ? <><Spinner /> Starting…</> : "Refresh news now"}</button>
        </>}
      />
      {error && <Notice tone="bad">{error}</Notice>}
      {refreshMsg && <Notice tone={refreshMsg.tone}>{refreshMsg.text}</Notice>}

      <Metrics items={[
        { label: "Reading now", value: fmtInt(report?.online), hint: "live visitors" },
        { label: "Visits today", value: fmtInt(today?.visits), hint: `${fmtInt(today?.uniques)} unique (New York day)` },
        { label: "Stories live", value: fmtInt(news?.articles?.length), hint: news ? `updated ${timeAgo(news.lastUpdatedIso)}` : undefined,
          tone: ageMin !== null && ageMin > 5 * 60 ? "warn" : undefined },
        { label: "Subscribers", value: fmtInt(approved), hint: pending ? `${pending} awaiting approval` : "none waiting", tone: pending ? "warn" : undefined },
      ]} />

      {pending > 0 && (
        <Notice tone="warn">
          {pending} subscriber{pending === 1 ? " is" : "s are"} waiting for approval. <a href="#subscribers" onClick={e => { e.preventDefault(); go("subscribers"); }}>Review now →</a>
        </Notice>
      )}

      <Tabs label="Overview" active={active} onChange={setTab} tabs={[
        { key: "summary", label: "Summary" },
        { key: "briefing", label: "Briefing", count: news?.articles?.length ?? null },
        { key: "runs", label: "Automation runs", count: runs ? failedRuns : null, tone: "warn" },
      ]} />
      <TabPanel tab={active}>
        {active === "summary" && (
          <>
            <div className="adm-grid">
          <Card title="Checks" description={schedule ? describeSchedule(schedule) : "Loading…"}
            actions={<button className="adm-btn adm-btn--secondary adm-btn--small" onClick={() => go("schedule")}>Edit</button>}>
            {upcoming.length ? (
              <dl className="adm-kv">
                {upcoming.map((r: any, i: number) => (
                  <Fragment key={r.at}><dt>{i === 0 ? "Next check" : "Then"}</dt><dd>{fmtEastern(r.at)} <span className="adm-muted">· {r.cadence.startsWith("business") ? "business hours" : "off-hours"}</span></dd></Fragment>
                ))}
              </dl>
            ) : <Empty>{schedule ? "No checks in the next week — review the schedule." : <Spinner />}</Empty>}
          </Card>

          <Card title="Alerts" actions={<button className="adm-btn adm-btn--secondary adm-btn--small" onClick={() => go("alerts")}>Edit</button>}>
            {settings ? (
              <dl className="adm-kv">
                <dt>Minimum score</dt><dd>{settings.threshold}</dd>
                <dt>News age</dt><dd>{settings.maxAgeHours === null ? "Today only" : `Last ${settings.maxAgeHours} h`}</dd>
                <dt>Per check</dt><dd>Up to {settings.maxAlertsPerRun}</dd>
                <dt>Public news</dt><dd>{settings.mediaAlerts ? <>On · minimum {settings.mediaMinScore}</> : "Off"}</dd>
                <dt>Channels</dt><dd>{channels.length ? channels.join(", ") : "None configured"}</dd>
              </dl>
            ) : <Empty><Spinner /></Empty>}
          </Card>
            </div>
            <div style={{ height: 20 }} />
              <Card title="System" actions={<button className="adm-btn adm-btn--secondary adm-btn--small" onClick={() => go("system")}>Details</button>}>
                <div className="adm-chips">
                  <Badge tone={storageOk ? "good" : health ? "bad" : "neutral"}>Database {storageOk ? "healthy" : health ? "problem" : "…"}</Badge>
                  <Badge tone={channels.length ? "good" : "warn"}>{channels.length} alert channel{channels.length === 1 ? "" : "s"}</Badge>
                  <Badge tone={failedRuns ? "bad" : runs ? "good" : "neutral"}>{failedRuns ? `${failedRuns} recent run failures` : "Automation OK"}</Badge>
                </div>
              </Card>
          </>
        )}
        {active === "briefing" && (
        <Card title="Briefing" description={news?.lastUpdated ?? "Loading…"}
          actions={ageMin !== null && <Badge tone={ageMin > 5 * 60 ? "warn" : "good"}>{ageMin > 5 * 60 ? "Stale" : "Fresh"}</Badge>}>
          {news ? (
            <table>
              <thead><tr><th>Section</th><th className="num">Stories</th><th style={{ width: "45%" }} /></tr></thead>
              <tbody>
                {Object.keys(SECTION_LABELS).map(key => {
                  const n = sections[key] ?? 0;
                  const max = Math.max(1, ...Object.values(sections));
                  return (
                    <tr key={key}>
                      <td>{SECTION_LABELS[key]}</td>
                      <td className="num">{n}</td>
                      <td><div className="adm-bar"><span style={{ width: `${(n / max) * 100}%` }} /></div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <Empty><Spinner /></Empty>}
        </Card>

        )}
        {active === "runs" && (
      <Card flush title="Recent automation runs"
        description={<>GitHub Actions — monitor, refresh and health checks.{failedRuns ? <> <Badge tone="bad">{failedRuns} failed</Badge></> : null}</>}
        actions={<a className="adm-btn adm-btn--secondary adm-btn--small" style={{ textDecoration: "none" }} href={`https://github.com/${REPO}/actions`} target="_blank" rel="noreferrer">Open in GitHub ↗</a>}>
        {runsError ? <div style={{ padding: "0 22px 18px" }}><Notice tone="warn">{runsError}</Notice></div> :
         !runs ? <Empty><Spinner /></Empty> :
         runs.length === 0 ? <Empty>No runs yet.</Empty> : (
          <div className="adm-table-wrap">
            <table>
              <thead><tr><th>Workflow</th><th>Trigger</th><th>Result</th><th>Started</th><th className="num">Duration</th></tr></thead>
              <tbody>
                {runs.slice(0, 10).map(r => {
                  const secs = r.run_started_at ? Math.max(0, Math.round((Date.parse(r.updated_at) - Date.parse(r.run_started_at)) / 1000)) : null;
                  const tone = r.status !== "completed" ? "accent" : r.conclusion === "success" ? "good" : r.conclusion === "failure" ? "bad" : "neutral";
                  return (
                    <tr key={r.id}>
                      <td><a href={r.html_url} target="_blank" rel="noreferrer">{r.name}</a></td>
                      <td className="adm-muted">{r.event === "workflow_dispatch" ? "scheduled/manual" : r.event.replace("_", " ")}</td>
                      <td><Badge tone={tone}>{r.status !== "completed" ? r.status.replace("_", " ") : r.conclusion ?? "done"}</Badge></td>
                      <td className="nowrap">{timeAgo(r.created_at)}</td>
                      <td className="num">{secs === null ? "—" : secs < 90 ? `${secs}s` : `${Math.round(secs / 60)}m`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

        )}
      </TabPanel>
    </>
  );
}
