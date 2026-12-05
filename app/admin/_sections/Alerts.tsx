"use client";
import { useEffect, useState } from "react";
import type { SectionProps } from "../page";
import { adminFetch, Badge, Card, Empty, Notice, PageHeader, Spinner, TabPanel, Tabs } from "../_ui";
import { ALERT_CATEGORIES } from "@/src/lib/alert-categories";

interface Settings { threshold: number; maxAgeHours: number | null; maxAlertsPerRun: number; mediaAlerts: boolean; mediaMinScore: number }
interface TestResult { channel: string; configured: boolean; success?: boolean; error?: string }

export default function AlertsSection({ secret, onError, tab, setTab }: SectionProps) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saved, setSaved] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [testCats, setTestCats] = useState<string[]>([ALERT_CATEGORIES[0].key]);
  const [testing, setTesting] = useState(false);
  const [testResults, setTestResults] = useState<TestResult[] | null>(null);

  useEffect(() => {
    adminFetch<{ settings: Settings }>(secret, "/api/admin/alert-settings")
      .then(d => { setSettings(d.settings); setSaved(d.settings); })
      .catch(e => setMessage({ tone: "bad", text: onError(e) }));
  }, [secret, onError]);

  const dirty = settings && saved && JSON.stringify(settings) !== JSON.stringify(saved);

  async function save() {
    if (!settings) return;
    setBusy(true); setMessage(null);
    try {
      const d = await adminFetch<{ settings: Settings }>(secret, "/api/admin/alert-settings", { method: "PATCH", body: JSON.stringify(settings) });
      setSettings(d.settings); setSaved(d.settings);
      setMessage({ tone: "good", text: "Saved. The next check uses these settings." });
    } catch (e) {
      setMessage({ tone: "bad", text: onError(e) });
    } finally { setBusy(false); }
  }

  async function sendTest() {
    const labels = ALERT_CATEGORIES.filter(c => testCats.includes(c.key)).map(c => c.label).join(", ");
    if (!window.confirm(`Send a real test alert (${labels}) to every configured channel and to subscribers of those categories?`)) return;
    setTesting(true); setTestResults(null);
    try {
      const d = await adminFetch<{ results: TestResult[] }>(secret, "/api/test-notify", { method: "POST", body: JSON.stringify({ categories: testCats }) });
      setTestResults(d.results);
    } catch (e) {
      setTestResults([{ channel: "Request", configured: true, success: false, error: onError(e) }]);
    } finally { setTesting(false); }
  }

  if (!settings) return <><PageHeader eyebrow="Alerts" title="Alert settings" />{message ? <Notice tone="bad">{message.text}</Notice> : <Empty><Spinner /></Empty>}</>;

  const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });
  const active = ["sensitivity", "public", "test"].includes(tab) ? tab : "sensitivity";

  return (
    <>
      <PageHeader eyebrow="Alerts" title="Alert settings"
        description="How sensitive Telegram, ntfy and other alerts are. Trusted-source, direct-link, non-AI and meaningful-news checks always stay on."
        actions={<button className="adm-btn" onClick={save} disabled={busy || !dirty}>{busy ? <><Spinner /> Saving…</> : dirty ? "Save changes" : "Saved"}</button>} />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {dirty && active === "test" && <Notice tone="warn">You have unsaved changes on the other tabs.</Notice>}

      <Tabs label="Alert settings" active={active} onChange={setTab} tabs={[
        { key: "sensitivity", label: "Sensitivity" },
        { key: "public", label: "Public news" },
        { key: "test", label: "Test alert" },
      ]} />
      <TabPanel tab={active}>
      {active === "sensitivity" && (
        <Card title="Sensitivity" description="Official government sources score 100.">
          <div className="adm-form">
            <label className="adm-field">Minimum alert score (0–100)
              <input type="number" min={0} max={100} value={settings.threshold} onChange={e => set({ threshold: Number(e.target.value) })} />
              <small className="adm-muted">Higher means fewer alerts. Recommended: 65. Subscribers can have their own minimum.</small>
            </label>
            <label className="adm-field">Publication age
              <select value={settings.maxAgeHours === null ? "today" : String(settings.maxAgeHours)}
                onChange={e => set({ maxAgeHours: e.target.value === "today" ? null : Number(e.target.value) })}>
                <option value="today">Today only (recommended)</option>
                <option value="24">Last 24 hours</option><option value="48">Last 48 hours</option>
                <option value="72">Last 72 hours</option><option value="168">Last 7 days</option>
              </select>
            </label>
            <label className="adm-field">Maximum alerts per check (1–10)
              <input type="number" min={1} max={10} value={settings.maxAlertsPerRun} onChange={e => set({ maxAlertsPerRun: Number(e.target.value) })} />
            </label>
          </div>
        </Card>
      )}

      {active === "public" && (
        <Card title="Public news" description="Reuters, AP, BBC, Al Jazeera and other well-known outlets."
          actions={<Badge tone={settings.mediaAlerts ? "good" : "neutral"}>{settings.mediaAlerts ? "On" : "Off"}</Badge>}>
          <div className="adm-form">
            <label className="adm-check">
              <input type="checkbox" checked={settings.mediaAlerts} onChange={e => set({ mediaAlerts: e.target.checked })} />
              Alert on public news outlets
            </label>
            <p className="adm-muted" style={{ margin: 0 }}>Only stories whose headline is about sanctions, export controls, designations or money laundering. AI-rewritten summaries never alert.</p>
            <label className="adm-field">Public news minimum score (0–100)
              <input type="number" min={0} max={100} disabled={!settings.mediaAlerts} value={settings.mediaMinScore} onChange={e => set({ mediaMinScore: Number(e.target.value) })} />
              <small className="adm-muted">Recommended: 40 (about one or two a week). News rarely scores above 55.</small>
            </label>
          </div>
        </Card>
      )}

      {active === "test" && (
      <Card title="Send a test alert" description="Checks that each channel and category routing works. This sends real messages.">
        <div className="adm-form" style={{ maxWidth: "none" }}>
          <div className="adm-chips" role="group" aria-label="Test categories">
            {ALERT_CATEGORIES.map(c => {
              const on = testCats.includes(c.key);
              return <button key={c.key} type="button" className="adm-chip" aria-pressed={on}
                onClick={() => setTestCats(on ? testCats.filter(k => k !== c.key) : [...testCats, c.key])}>{c.label}</button>;
            })}
          </div>
          <div><button className="adm-btn adm-btn--secondary" onClick={sendTest} disabled={testing || testCats.length === 0}>{testing ? <><Spinner /> Sending…</> : "Send test alert"}</button></div>
          {testResults && (
            <div className="adm-table-wrap">
              <table>
                <thead><tr><th>Channel</th><th>Result</th><th>Detail</th></tr></thead>
                <tbody>
                  {testResults.map(r => (
                    <tr key={r.channel}>
                      <td>{r.channel}</td>
                      <td>{!r.configured ? <Badge>Not set up</Badge> : r.success ? <Badge tone="good">Sent</Badge> : <Badge tone="bad">Failed</Badge>}</td>
                      <td className="adm-muted">{r.error ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
      )}
      </TabPanel>
    </>
  );
}
