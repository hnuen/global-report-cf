"use client";

import { FormEvent, useState } from "react";

type Settings = {
  threshold: number;
  maxAgeHours: number | null;
  maxAlertsPerRun: number;
  mediaAlerts: boolean;
  mediaMinScore: number;
};

type Schedule = {
  timeZone: string;
  businessDays: number[];
  businessStartHour: number;
  businessEndHour: number;
  businessIntervalMinutes: number;
  offHoursIntervalMinutes: number;
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const BUSINESS_INTERVALS = [5, 10, 15, 20, 30, 60];
const OFF_HOURS_INTERVALS = [15, 30, 60, 120, 180, 240, 360, 480, 720];
const HOURS = Array.from({ length: 25 }, (_, h) => h);

const fieldStyle = { width: "100%", padding: "10px 12px", border: "1px solid #bbb", borderRadius: 4, fontSize: 15, background: "white" };
const sectionStyle = { background: "white", border: "1px solid #e2dccf", borderRadius: 6, padding: "22px 22px 24px", display: "grid", gap: 18 } as const;
const buttonStyle = { padding: "12px 20px", background: "#8a2424", color: "white", border: 0, borderRadius: 4, fontWeight: 600, cursor: "pointer" } as const;
const h2Style = { fontFamily: '"Playfair Display", serif', fontSize: 22, margin: 0 };

const intervalLabel = (m: number) => (m >= 60 && m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minutes`);
const hourLabel = (h: number) => (h === 24 ? "midnight (end of day)" : `${h === 0 ? 12 : h > 12 ? h - 12 : h}:00 ${h < 12 ? "AM" : "PM"}`);

export default function AlertSettingsPage() {
  const [secret, setSecret] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [summary, setSummary] = useState("");
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const headers = { "Content-Type": "application/json", "x-admin-secret": secret };

  async function load(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage(null);
    const [alertsRes, scheduleRes] = await Promise.all([
      fetch("/api/admin/alert-settings", { headers }).catch(() => null),
      fetch("/api/admin/monitor-schedule", { headers }).catch(() => null),
    ]);
    if (alertsRes?.status === 401 || scheduleRes?.status === 401) setMessage({ text: "Incorrect admin password.", ok: false });
    else if (!alertsRes?.ok || !scheduleRes?.ok) setMessage({ text: "Could not load settings.", ok: false });
    else {
      setSettings((await alertsRes.json()).settings);
      const data = await scheduleRes.json();
      setSchedule(data.schedule); setSummary(data.summary);
    }
    setBusy(false);
  }

  async function saveAlerts() {
    if (!settings) return;
    setBusy(true); setMessage(null);
    const response = await fetch("/api/admin/alert-settings", { method: "PATCH", headers, body: JSON.stringify(settings) }).catch(() => null);
    const data = response ? await response.json().catch(() => ({})) : {};
    setMessage(response?.ok
      ? { text: "Alert settings saved. The next monitor run will use them.", ok: true }
      : { text: data.error ?? "Could not save alert settings.", ok: false });
    setBusy(false);
  }

  async function saveSchedule() {
    if (!schedule) return;
    setBusy(true); setMessage(null);
    const response = await fetch("/api/admin/monitor-schedule", { method: "PATCH", headers, body: JSON.stringify(schedule) }).catch(() => null);
    const data = response ? await response.json().catch(() => ({})) : {};
    if (response?.ok) { setSchedule(data.schedule); setSummary(data.summary); }
    setMessage(response?.ok
      ? { text: "Schedule saved. It takes effect at the next 5-minute tick.", ok: true }
      : { text: data.error ?? "Could not save the schedule.", ok: false });
    setBusy(false);
  }

  const toggleDay = (day: number) => {
    if (!schedule) return;
    const days = schedule.businessDays.includes(day)
      ? schedule.businessDays.filter(d => d !== day)
      : [...schedule.businessDays, day].sort();
    setSchedule({ ...schedule, businessDays: days });
  };

  return <main style={{ minHeight: "100vh", background: "#f5f0e8", color: "#1a1a1a", padding: "48px 20px", fontFamily: '"IBM Plex Sans", sans-serif' }}>
    <div style={{ maxWidth: 660, margin: "0 auto" }}>
      <h1 style={{ fontFamily: '"Playfair Display", serif', fontSize: 32, marginBottom: 8 }}>Alert controls</h1>
      <p style={{ color: "#555", lineHeight: 1.55, marginBottom: 28 }}>Adjust how often sources are checked and how sensitive alerts are, without redeploying. Trusted source, direct article link, non-AI, and meaningful-news checks always remain enforced.</p>

      {!settings || !schedule ? <form onSubmit={load} style={{ display: "flex", gap: 8 }}>
        <input type="password" value={secret} onChange={e => setSecret(e.target.value)} placeholder="Admin password" style={fieldStyle} />
        <button disabled={busy || !secret} style={buttonStyle}>{busy ? "Checking..." : "Unlock"}</button>
      </form> : <div style={{ display: "grid", gap: 26 }}>

        <section style={sectionStyle} aria-labelledby="schedule-heading">
          <h2 id="schedule-heading" style={h2Style}>Check schedule</h2>
          <p style={{ margin: 0, color: "#555", lineHeight: 1.5 }}>How often OFAC and Treasury are checked (every run), with the other sources rotating in. Times are U.S. Eastern.</p>
          <p style={{ margin: 0, padding: "10px 12px", background: "#f5f0e8", borderRadius: 4, fontSize: 14 }}><strong>Current:</strong> {summary}</p>

          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ marginBottom: 8 }}>Business days</legend>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {DAYS.map((label, day) => {
                const on = schedule.businessDays.includes(day);
                return <button key={label} type="button" aria-pressed={on} onClick={() => toggleDay(day)}
                  style={{ padding: "8px 12px", borderRadius: 4, border: "1px solid #8a2424", background: on ? "#8a2424" : "white", color: on ? "white" : "#8a2424", cursor: "pointer" }}>{label}</button>;
              })}
            </div>
          </fieldset>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <label>Business hours start
              <select value={schedule.businessStartHour} onChange={e => setSchedule({ ...schedule, businessStartHour: Number(e.target.value) })} style={{ ...fieldStyle, marginTop: 7 }}>
                {HOURS.slice(0, 24).map(h => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </select>
            </label>
            <label>Business hours end
              <select value={schedule.businessEndHour} onChange={e => setSchedule({ ...schedule, businessEndHour: Number(e.target.value) })} style={{ ...fieldStyle, marginTop: 7 }}>
                {HOURS.slice(1).map(h => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </select>
            </label>
          </div>

          <label>During business hours, check every
            <select value={schedule.businessIntervalMinutes} onChange={e => setSchedule({ ...schedule, businessIntervalMinutes: Number(e.target.value) })} style={{ ...fieldStyle, marginTop: 7 }}>
              {BUSINESS_INTERVALS.map(m => <option key={m} value={m}>{intervalLabel(m)}</option>)}
            </select>
          </label>
          <label>All other times and days, check every
            <select value={schedule.offHoursIntervalMinutes} onChange={e => setSchedule({ ...schedule, offHoursIntervalMinutes: Number(e.target.value) })} style={{ ...fieldStyle, marginTop: 7 }}>
              {OFF_HOURS_INTERVALS.map(m => <option key={m} value={m}>{intervalLabel(m)}</option>)}
            </select>
            <small style={{ color: "#666" }}>Off-hours checks run on the clock (e.g. every 4 hours = 12 AM, 4 AM, 8 AM, 8 PM).</small>
          </label>
          <button onClick={saveSchedule} disabled={busy || schedule.businessDays.length === 0 || schedule.businessEndHour <= schedule.businessStartHour} style={buttonStyle}>{busy ? "Saving..." : "Save schedule"}</button>
          {schedule.businessEndHour <= schedule.businessStartHour && <small style={{ color: "#8a2424" }}>End time must be after start time.</small>}
        </section>

        <section style={sectionStyle} aria-labelledby="alerts-heading">
          <h2 id="alerts-heading" style={h2Style}>Alert sensitivity</h2>
          <label>Minimum alert score (0–100)
            <input type="number" min={0} max={100} value={settings.threshold} onChange={e => setSettings({ ...settings, threshold: Number(e.target.value) })} style={{ ...fieldStyle, marginTop: 7 }} />
            <small style={{ color: "#666" }}>Higher means fewer alerts. Recommended: 65. Official government sources score 100.</small>
          </label>
          <label>Publication age
            <select value={settings.maxAgeHours === null ? "today" : String(settings.maxAgeHours)} onChange={e => setSettings({ ...settings, maxAgeHours: e.target.value === "today" ? null : Number(e.target.value) })} style={{ ...fieldStyle, marginTop: 7 }}>
              <option value="today">Today only (recommended)</option><option value="24">Last 24 hours</option><option value="48">Last 48 hours</option><option value="72">Last 72 hours</option><option value="168">Last 7 days</option>
            </select>
          </label>
          <label>Maximum alerts per monitor run (1–10)
            <input type="number" min={1} max={10} value={settings.maxAlertsPerRun} onChange={e => setSettings({ ...settings, maxAlertsPerRun: Number(e.target.value) })} style={{ ...fieldStyle, marginTop: 7 }} />
          </label>

          <h3 style={{ margin: "8px 0 0", fontSize: 17 }}>Public news alerts</h3>
          <label style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <input type="checkbox" checked={settings.mediaAlerts} onChange={e => setSettings({ ...settings, mediaAlerts: e.target.checked })} style={{ width: 18, height: 18 }} />
            Alert on public news outlets (Reuters, AP, BBC, Al Jazeera, …)
          </label>
          <small style={{ color: "#666", marginTop: -10 }}>Only stories whose headline is about sanctions, export controls, designations or money laundering. AI-rewritten summaries never alert.</small>
          <label>Public news minimum score (0–100)
            <input type="number" min={0} max={100} disabled={!settings.mediaAlerts} value={settings.mediaMinScore} onChange={e => setSettings({ ...settings, mediaMinScore: Number(e.target.value) })} style={{ ...fieldStyle, marginTop: 7 }} />
            <small style={{ color: "#666" }}>Recommended: 40 (about one or two alerts a week). News stories rarely score above 55, so values above that will mean almost no news alerts.</small>
          </label>
          <button onClick={saveAlerts} disabled={busy} style={buttonStyle}>{busy ? "Saving..." : "Save alert settings"}</button>
        </section>
      </div>}
      {message && <p role="status" style={{ color: message.ok ? "#2e7d32" : "#8a2424", marginTop: 18 }}>{message.text}</p>}
    </div>
  </main>;
}
