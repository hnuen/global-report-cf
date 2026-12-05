"use client";
import { useEffect, useMemo, useState } from "react";
import type { SectionProps } from "../page";
import { adminFetch, Badge, Card, Empty, fmtEastern, Notice, PageHeader, Spinner, TabPanel, Tabs } from "../_ui";
// @ts-ignore — plain JS module shared with the cron Worker
import { nextRuns, describeSchedule, validateSchedule, BUSINESS_INTERVAL_CHOICES, OFF_HOURS_INTERVAL_CHOICES } from "../../../cron-worker/src/schedule.js";

interface Schedule {
  timeZone: string; businessDays: number[]; businessStartHour: number; businessEndHour: number;
  businessIntervalMinutes: number; offHoursIntervalMinutes: number;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const interval = (m: number) => (m >= 60 && m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minutes`);
const hourLabel = (h: number) => (h === 24 ? "Midnight (end of day)" : `${h === 0 ? 12 : h > 12 ? h - 12 : h}:00 ${h < 12 ? "AM" : "PM"}`);

export default function ScheduleSection({ secret, onError, tab, setTab }: SectionProps) {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [saved, setSaved] = useState<Schedule | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);

  useEffect(() => {
    adminFetch<{ schedule: Schedule }>(secret, "/api/admin/monitor-schedule")
      .then(d => { setSchedule(d.schedule); setSaved(d.schedule); })
      .catch(e => setMessage({ tone: "bad", text: onError(e) }));
  }, [secret, onError]);

  // Validate locally with the same rules the server and the cron Worker use.
  const validation = useMemo(() => {
    if (!schedule) return { ok: false, error: null as string | null };
    try { validateSchedule(schedule); return { ok: true, error: null }; }
    catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  }, [schedule]);
  const preview = useMemo(() => (schedule && validation.ok ? nextRuns(schedule, Date.now(), 8) : []), [schedule, validation.ok]);
  const dirty = schedule && saved && JSON.stringify(schedule) !== JSON.stringify(saved);

  async function save() {
    if (!schedule) return;
    setBusy(true); setMessage(null);
    try {
      const d = await adminFetch<{ schedule: Schedule }>(secret, "/api/admin/monitor-schedule", { method: "PATCH", body: JSON.stringify(schedule) });
      setSchedule(d.schedule); setSaved(d.schedule);
      setMessage({ tone: "good", text: "Saved. It takes effect at the next 5-minute tick." });
    } catch (e) {
      setMessage({ tone: "bad", text: onError(e) });
    } finally { setBusy(false); }
  }

  if (!schedule) return <><PageHeader eyebrow="Alerts" title="Check schedule" />{message ? <Notice tone="bad">{message.text}</Notice> : <Empty><Spinner /></Empty>}</>;
  const set = (patch: Partial<Schedule>) => setSchedule({ ...schedule, ...patch });
  const active = ["settings", "preview"].includes(tab) ? tab : "settings";

  return (
    <>
      <PageHeader eyebrow="Alerts" title="Check schedule"
        description="How often OFAC and Treasury are checked (every run), with the other sources rotating in. Times are U.S. Eastern."
        actions={<>
          {dirty && <button className="adm-btn adm-btn--secondary" onClick={() => { setSchedule(saved); setMessage(null); }}>Discard</button>}
          <button className="adm-btn" onClick={save} disabled={busy || !dirty || !validation.ok}>{busy ? <><Spinner /> Saving…</> : dirty ? "Save schedule" : "Saved"}</button>
        </>} />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {validation.error && <Notice tone="bad">{validation.error}</Notice>}

      <Tabs label="Check schedule" active={active} onChange={setTab} tabs={[
        { key: "settings", label: "Settings" },
        { key: "preview", label: dirty ? "Next checks (unsaved)" : "Next checks" },
      ]} />
      <TabPanel tab={active}>
      {active === "settings" && (
        <Card title="Business hours" description={saved ? <>Saved: {describeSchedule(saved)}</> : undefined}>
          <div className="adm-form">
            <div className="adm-field">Business days
              <div className="adm-chips" role="group" aria-label="Business days">
                {DAYS.map((label, day) => {
                  const on = schedule.businessDays.includes(day);
                  return <button key={label} type="button" className="adm-chip" aria-pressed={on}
                    onClick={() => set({ businessDays: on ? schedule.businessDays.filter(d => d !== day) : [...schedule.businessDays, day].sort() })}>{label}</button>;
                })}
              </div>
            </div>
            <div className="adm-row">
              <label className="adm-field">Starts
                <select value={schedule.businessStartHour} onChange={e => set({ businessStartHour: Number(e.target.value) })}>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                </select>
              </label>
              <label className="adm-field">Ends
                <select value={schedule.businessEndHour} onChange={e => set({ businessEndHour: Number(e.target.value) })}>
                  {Array.from({ length: 24 }, (_, i) => i + 1).map(h => <option key={h} value={h}>{hourLabel(h)}</option>)}
                </select>
              </label>
            </div>
            <label className="adm-field">During business hours, check every
              <select value={schedule.businessIntervalMinutes} onChange={e => set({ businessIntervalMinutes: Number(e.target.value) })}>
                {(BUSINESS_INTERVAL_CHOICES as number[]).map(m => <option key={m} value={m}>{interval(m)}</option>)}
              </select>
            </label>
            <label className="adm-field">All other times and days, check every
              <select value={schedule.offHoursIntervalMinutes} onChange={e => set({ offHoursIntervalMinutes: Number(e.target.value) })}>
                {(OFF_HOURS_INTERVAL_CHOICES as number[]).map(m => <option key={m} value={m}>{interval(m)}</option>)}
              </select>
              <small className="adm-muted">Off-hours checks run on the clock — every 4 hours means 12, 4 and 8 AM/PM.</small>
            </label>
          </div>
        </Card>
      )}

      {active === "preview" && (
        <Card flush title="Next checks" description={dirty ? "Preview of your unsaved changes." : "With the saved schedule."}>
          {preview.length ? (
            <table>
              <thead><tr><th>When (Eastern)</th><th>Period</th><th className="num">Source batches</th></tr></thead>
              <tbody>
                {preview.map((r: any) => (
                  <tr key={r.at}>
                    <td className="nowrap">{fmtEastern(r.at)}</td>
                    <td><Badge tone={r.cadence.startsWith("business") ? "accent" : "neutral"}>{r.cadence.startsWith("business") ? "Business hours" : "Off-hours"}</Badge></td>
                    <td className="num" title={r.batches}>{r.batches.split(",").length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty>{validation.ok ? "No checks in the next week." : "Fix the schedule to see a preview."}</Empty>}
        </Card>
      )}
      </TabPanel>
    </>
  );
}
