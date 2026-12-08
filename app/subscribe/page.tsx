"use client";

import { useState } from "react";
import { css, SECTIONS, LABELS } from "../AppContent";
import { ALERT_CATEGORIES } from "@/src/lib/alert-categories";
import { ALERT_PROGRAMS } from "@/src/lib/alert-programs";

type Channel = "telegram" | "whatsapp" | "sms" | "ntfy";

const PAPER = "#ffffff";
const INK = "#111111";
const ACCENT = "#cc0000";
const MUTED = "#6b7280";
const RULE = "#e5e7eb";

export default function SubscribePage() {
  const [channel, setChannel] = useState<Channel>("telegram");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [allPrograms, setAllPrograms] = useState(true);
  const [programs, setPrograms] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string; deepLink?: string } | null>(null);

  const toggleCategory = (key: string) =>
    setCategories(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));
  const toggleProgram = (key: string) =>
    setPrograms(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));
  const wantsSanctions = categories.includes("sanctions");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (categories.length === 0) {
      setResult({ ok: false, message: "Please choose at least one alert category." });
      return;
    }
    if (wantsSanctions && !allPrograms && programs.length === 0) {
      setResult({ ok: false, message: "Choose at least one sanctions program, or tick All programs." });
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel, phone, email, name, categories, programs: wantsSanctions && !allPrograms ? programs : [] }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResult({ ok: false, message: data.error ?? "Something went wrong." });
      } else if (data.telegramDeepLink) {
        setResult({ ok: true, message: data.message, deepLink: data.telegramDeepLink });
      } else {
        setResult({ ok: true, message: data.warning ?? data.message ?? "Request submitted." });
      }
    } catch {
      setResult({ ok: false, message: "Network error — please try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ minHeight: "100vh", background: PAPER, color: INK, fontFamily: '"IBM Plex Sans", sans-serif' }}>
      <style>{css}</style>

      <div className="masthead">
        <div className="mast-inner">
          <a href="/" style={{ textDecoration: "none" }}>
            <span className="pub-name">The Global Report</span>
          </a>
        </div>
      </div>

      <div className="sec-nav">
        <div className="sec-nav-inner">
          {SECTIONS.map(s => (
            <a
              key={s}
              href={s === "all" ? "/" : `/?section=${s}`}
              className={`sec-tab ${s}`}
              style={{ textDecoration: "none", display: "block" }}
            >
              {LABELS[s]}
            </a>
          ))}
          <a href="/contact" className="sec-tab contact">
            Contact Us
          </a>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "center", padding: "48px 20px" }}>
        <div style={{ maxWidth: 480, width: "100%" }}>
          <h1
            style={{
              fontFamily: '"Playfair Display", serif',
              fontWeight: 900,
              fontSize: 32,
              marginBottom: 8,
            }}
          >
            Get Alerts
          </h1>
          <p style={{ color: MUTED, marginBottom: 32, lineHeight: 1.5 }}>
            Register to receive breaking sanctions, export-control, and enforcement
            alerts. Every request is reviewed before alerts start.
          </p>
          <p style={{ color: MUTED, marginTop: -20, marginBottom: 28, fontSize: 14 }}>
            Already subscribed? <a href="/account" style={{ color: ACCENT }}>Sign in</a> with the same email to change your alerts.
          </p>

          {result ? (
            <div
              style={{
                background: result.ok ? "#f0fdf4" : "#fef2f2",
                border: `1px solid ${result.ok ? "#bbf7d0" : "#fecaca"}`,
                borderRadius: 6,
                padding: 20,
                lineHeight: 1.5,
              }}
            >
              <p style={{ margin: 0, marginBottom: result.deepLink ? 16 : 0 }}>{result.message}</p>
              {result.deepLink && (
                <a
                  href={result.deepLink}
                  style={{
                    display: "inline-block",
                    background: "#229ED9",
                    color: "#fff",
                    textDecoration: "none",
                    padding: "10px 20px",
                    borderRadius: 4,
                    fontWeight: 500,
                  }}
                >
                  Open Telegram &amp; tap Start
                </a>
              )}
              <div style={{ marginTop: 16 }}>
                <button
                  onClick={() => setResult(null)}
                  style={{
                    background: "none",
                    border: "none",
                    color: ACCENT,
                    textDecoration: "underline",
                    cursor: "pointer",
                    padding: 0,
                    font: "inherit",
                  }}
                >
                  Register another
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit}>
              <label style={{ display: "block", fontSize: 14, marginBottom: 6, fontWeight: 500 }}>
                Name (optional)
              </label>
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Jane Doe"
                style={inputStyle}
              />

              <label style={{ display: "block", fontSize: 14, marginBottom: 6, marginTop: 18, fontWeight: 500 }}>
                Email{channel === "ntfy" ? "" : " (optional)"}
              </label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="jane@example.com"
                required={channel === "ntfy"}
                style={inputStyle}
              />
              {channel === "ntfy" && (
                <p style={{ fontSize: 12, color: MUTED, marginTop: 4, marginBottom: 0 }}>
                  Required — we'll email your private ntfy topic after approval.
                </p>
              )}

              <label style={{ display: "block", fontSize: 14, marginBottom: 6, marginTop: 18, fontWeight: 500 }}>
                Which alerts do you want? <span style={{ color: ACCENT }}>*</span>
              </label>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 4 }}>
                {ALERT_CATEGORIES.map(c => (
                  <label
                    key={c.key}
                    style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}
                  >
                    <input
                      type="checkbox"
                      checked={categories.includes(c.key)}
                      onChange={() => toggleCategory(c.key)}
                    />
                    {c.label}
                  </label>
                ))}
              </div>
              <p style={{ fontSize: 12, color: MUTED, marginTop: 4, marginBottom: 0 }}>
                Choose at least one — you'll only receive alerts for the categories you pick.
              </p>

              {wantsSanctions && (
                <fieldset style={{ border: `1px solid ${RULE}`, borderRadius: 4, padding: "12px 14px", margin: "14px 0 0" }}>
                  <legend style={{ fontSize: 14, fontWeight: 500, padding: "0 6px" }}>Sanctions programs</legend>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
                    <input type="checkbox" checked={allPrograms} onChange={e => setAllPrograms(e.target.checked)} />
                    All programs
                  </label>
                  {!allPrograms && (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 8, marginTop: 10 }}>
                      {ALERT_PROGRAMS.map(p => (
                        <label key={p.key} title={p.hint} style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 14, cursor: "pointer" }}>
                          <input type="checkbox" checked={programs.includes(p.key)} onChange={() => toggleProgram(p.key)} style={{ marginTop: 3 }} />
                          <span>{p.label}<span style={{ display: "block", fontSize: 12, color: MUTED }}>{p.hint}</span></span>
                        </label>
                      ))}
                    </div>
                  )}
                  <p style={{ fontSize: 12, color: MUTED, marginTop: 8, marginBottom: 0 }}>
                    Applies to sanctions and penalty alerts. A notice that names several programs reaches you if you picked any of them.
                  </p>
                </fieldset>
              )}

              <label style={{ display: "block", fontSize: 14, marginBottom: 6, marginTop: 18, fontWeight: 500 }}>
                How should we reach you?
              </label>
              <div style={{ display: "flex", gap: 8, marginBottom: 18, flexWrap: "wrap" }}>
                {(["telegram", "whatsapp", "sms", "ntfy"] as Channel[]).map(c => (
                  <button
                    type="button"
                    key={c}
                    onClick={() => setChannel(c)}
                    style={{
                      flex: 1,
                      minWidth: 70,
                      padding: "10px 0",
                      borderRadius: 4,
                      border: `1px solid ${channel === c ? ACCENT : "#ccc"}`,
                      background: channel === c ? ACCENT : "#fff",
                      color: channel === c ? "#fff" : INK,
                      cursor: "pointer",
                      fontSize: 14,
                      fontWeight: 500,
                      textTransform: "capitalize",
                    }}
                  >
                    {c === "sms" ? "SMS" : c === "ntfy" ? "Ntfy" : c}
                  </button>
                ))}
              </div>

              {(channel === "whatsapp" || channel === "sms") && (
                <>
                  <label style={{ display: "block", fontSize: 14, marginBottom: 6, fontWeight: 500 }}>
                    Phone number (with country code)
                  </label>
                  <input
                    value={phone}
                    onChange={e => setPhone(e.target.value)}
                    placeholder="+14155551234"
                    required
                    style={inputStyle}
                  />
                </>
              )}

              {channel === "ntfy" && (
                <p style={{ fontSize: 13, color: MUTED, lineHeight: 1.5, marginTop: 18, marginBottom: 0 }}>
                  Install the <strong>ntfy</strong> app (iOS / Android).
                  After approval, you'll receive an email with your private topic name to subscribe to.
                </p>
              )}

              {channel === "telegram" && (
                <p style={{ fontSize: 13, color: MUTED, lineHeight: 1.5, marginBottom: 18 }}>
                  After submitting, you'll get a link to open Telegram and tap Start —
                  that's how the bot knows where to send your alerts.
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                style={{
                  width: "100%",
                  marginTop: 8,
                  padding: "12px 0",
                  borderRadius: 4,
                  border: "none",
                  background: busy ? "#e08888" : ACCENT,
                  color: "#fff",
                  fontSize: 15,
                  fontWeight: 500,
                  cursor: busy ? "default" : "pointer",
                }}
              >
                {busy ? "Submitting…" : "Request access"}
              </button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "10px 12px",
  borderRadius: 4,
  border: "1px solid #ccc",
  fontSize: 15,
  fontFamily: '"IBM Plex Sans", sans-serif',
  boxSizing: "border-box",
};
