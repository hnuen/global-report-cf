"use client";
import { useMemo, useState } from "react";
import type { SectionProps } from "../page";
import { adminFetch, Badge, Card, Empty, Metrics, Notice, PageHeader, Spinner, TabPanel, Tabs, timeAgo } from "../_ui";

interface SourceRow { name: string; url: string; ok: boolean; contentLength: number; error: string | null; articles: { headline: string; date: string; url: string }[] }
interface SourcesPayload { summary: { total: number; ok: number; failed: number }; sources: SourceRow[] }

/** Turn raw fetch errors into something readable. */
function explain(error: string | null): string {
  if (!error) return "Returned no usable content";
  if (/AbortError|aborted|timeout/i.test(error)) return "Timed out";
  const http = error.match(/HTTP (\d{3})/);
  if (http) {
    const code = Number(http[1]);
    if (code === 403) return "Blocked (HTTP 403) — the site refuses Cloudflare's servers";
    if (code === 404) return "Not found (HTTP 404) — the feed address changed";
    if (code === 429) return "Rate-limited (HTTP 429) — asked too often";
    return `HTTP ${code}`;
  }
  if (/exceeded \d+ bytes/.test(error)) return "Response too large (over 256 KB)";
  if (/content-type/i.test(error)) return "Not a feed (wrong content type)";
  return error.slice(0, 120);
}

export default function SourcesSection({ secret, onError, tab, setTab }: SectionProps) {
  const [data, setData] = useState<SourcesPayload | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  async function run() {
    setRunning(true); setError(null);
    try {
      setData(await adminFetch<SourcesPayload>(secret, "/api/sources"));
      setCheckedAt(Date.now());
    } catch (e) { setError(onError(e)); }
    finally { setRunning(false); }
  }

  const active = ["all", "failing"].includes(tab) ? tab : "all";
  const onlyFailed = active === "failing";
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.sources ?? [])
      .filter(s => (!onlyFailed || !s.ok) && (!q || s.name.toLowerCase().includes(q) || s.url.toLowerCase().includes(q)))
      .sort((a, b) => Number(a.ok) - Number(b.ok) || a.name.localeCompare(b.name));
  }, [data, onlyFailed, query]);

  const reasons = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of data?.sources ?? []) if (!s.ok) {
      const r = explain(s.error).replace(/ —.*/, "");
      map.set(r, (map.get(r) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [data]);

  return (
    <>
      <PageHeader eyebrow="Monitor" title="Sources"
        description="Checks every official feed the site reads, exactly as a refresh does, without saving anything."
        actions={<button className="adm-btn" onClick={run} disabled={running}>{running ? <><Spinner /> Checking ~40 sources…</> : data ? "Check again" : "Run source check"}</button>} />
      {error && <Notice tone="bad">{error}</Notice>}
      {!data && !running && (
        <Notice>Runs on demand only — each check makes about 40 outside requests and takes up to a minute.</Notice>
      )}

      {data && (
        <>
          <Metrics items={[
            { label: "Sources checked", value: data.summary.total, hint: checkedAt ? `checked ${timeAgo(checkedAt)}` : undefined },
            { label: "Working", value: data.summary.ok, tone: "good" },
            { label: "Failing", value: data.summary.failed, tone: data.summary.failed ? "warn" : undefined },
            { label: "Most common problem", value: reasons[0]?.[0] ?? "None", hint: reasons[0] ? `${reasons[0][1]} sources` : undefined },
          ]} />
          <Notice>
            Some failures are normal: several government sites block Cloudflare&apos;s servers, so those are collected by the GitHub refresh instead. A source that suddenly starts failing is worth a look.
          </Notice>
        </>
      )}

      {(data || running) && (
        <>
        <Tabs label="Source results" active={active} onChange={setTab} tabs={[
          { key: "all", label: "All results", count: data ? data.summary.total : null },
          { key: "failing", label: "Failing", count: data ? data.summary.failed : null, tone: "warn" },
        ]} />
        <TabPanel tab={active}>
        <Card flush title={onlyFailed ? "Failing sources" : "All sources"} actions={data &&
          <input type="search" placeholder="Filter by name" value={query} onChange={e => setQuery(e.target.value)} />}>
          {!data ? <Empty><Spinner /></Empty> : rows.length === 0 ? <Empty>No sources match.</Empty> : (
            <div className="adm-table-wrap">
              <table>
                <thead><tr><th>Source</th><th>Status</th><th className="num">Items</th><th>Latest item / problem</th></tr></thead>
                <tbody>
                  {rows.map(s => (
                    <tr key={s.name + s.url}>
                      <td style={{ minWidth: 200 }}>
                        <div style={{ fontWeight: 600 }}>{s.name}</div>
                        <a className="adm-muted" style={{ fontSize: 12.5, overflowWrap: "anywhere" }} href={s.url} target="_blank" rel="noreferrer">{s.url.replace(/^https?:\/\//, "").slice(0, 70)}{s.url.length > 78 ? "…" : ""}</a>
                      </td>
                      <td>{s.ok ? <Badge tone="good">Working</Badge> : <Badge tone="warn">Failing</Badge>}</td>
                      <td className="num">{s.ok ? s.articles.length : "—"}</td>
                      <td className="adm-muted" style={{ maxWidth: 420 }}>
                        {s.ok
                          ? (s.articles[0] ? <a href={s.articles[0].url} target="_blank" rel="noreferrer">{s.articles[0].headline}</a> : "Reachable, no new items")
                          : explain(s.error)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        </TabPanel>
        </>
      )}
    </>
  );
}
