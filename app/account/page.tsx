"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { css, SECTIONS, LABELS } from "../AppContent";
import ForumNavLink from "../components/ForumNavLink";
import { ALERT_CATEGORIES } from "@/src/lib/alert-categories";
import { ALERT_PROGRAMS } from "@/src/lib/alert-programs";
import { ALERT_SOURCE_GROUPS, ALL_SOURCE_UNITS, sourceUnitsFor, unitsOfGroup, type AlertSourceGroupInfo } from "@/src/lib/alert-sources";

const INK = "#111111";
const ACCENT = "#cc0000";
const MUTED = "#6b7280";
const RULE = "#e5e7eb";
const GROUPS: readonly AlertSourceGroupInfo[] = ALERT_SOURCE_GROUPS;
const ALL_PROGRAM_KEYS = ALERT_PROGRAMS.map(p => p.key);

type Json = Record<string, unknown> & { error?: string; needsCode?: boolean };

async function api<T extends Json>(url: string, method = "GET", body?: unknown): Promise<{ ok: boolean; status: number; data: T }> {
  try {
    const res = await fetch(url, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({})) as T;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "Network error. Check your connection and try again." } as T };
  }
}

interface Config extends Json { accountsReady: boolean; emailReady: boolean; turnstileSiteKey: string | null }
interface Device { current: boolean; remember: boolean; createdAt: number; lastSeenAt: number; expiresAt: number; userAgent: string | null }
interface Me extends Json {
  member: { email: string; displayName: string | null; hasAuthenticator: boolean; createdAt: number };
  session: { remember: boolean; expiresAt: number; fresh: boolean };
  devices: Device[];
}
interface Subscription {
  id: string; channel: string; contact: string; status: string;
  categories: string[]; programs: string[]; sources: string[]; createdAt: number;
}

const date = (seconds: number) => new Date(seconds * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function deviceName(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function AccountPage() {
  const [config, setConfig] = useState<Config | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    const res = await api<Me>("/api/account/me");
    setMe(res.ok ? res.data : null);
  }, []);

  useEffect(() => {
    (async () => {
      const cfg = await api<Config>("/api/account/config");
      setConfig(cfg.ok ? cfg.data : { accountsReady: false, emailReady: false, turnstileSiteKey: null });
      if (cfg.ok && cfg.data.accountsReady) await loadMe();
      setLoading(false);
    })();
  }, [loadMe]);

  return (
    <main style={{ minHeight: "100vh", background: "#fff", color: INK, fontFamily: '"IBM Plex Sans", sans-serif' }}>
      <style>{css}</style>
      <style>{ACCOUNT_CSS}</style>
      <div className="masthead">
        <div className="mast-inner">
          <a href="/" style={{ textDecoration: "none" }}><span className="pub-name">The Global Report</span></a>
        </div>
      </div>
      <div className="sec-nav">
        <div className="sec-nav-inner">
          {SECTIONS.map(s => (
            <a key={s} href={s === "all" ? "/" : `/?section=${s}`} className={`sec-tab ${s}`} style={{ textDecoration: "none", display: "block" }}>{LABELS[s]}</a>
          ))}
          <a href="/contact" className="sec-tab contact">Contact Us</a>
          <ForumNavLink className="sec-tab contact" />
        </div>
      </div>

      <div className="acct">
        {loading ? <p className="acct-muted">Loading…</p>
          : !config?.accountsReady ? (
            <section className="acct-card">
              <h1>Member sign-in</h1>
              <p className="acct-muted">Member accounts are not switched on yet. Please check back soon.</p>
            </section>
          ) : me ? (
            <Dashboard me={me} reload={loadMe} onSignedOut={() => setMe(null)} />
          ) : (
            <SignIn config={config} onSignedIn={async () => {
              await loadMe();
              // Back to the forum page that sent them here (forum links only).
              const next = new URLSearchParams(window.location.search).get("next");
              if (next && /^\/forum(\/|\?|$)/.test(next)) window.location.assign(next);
            }} />
          )}
      </div>
    </main>
  );
}

// ── Signing in ───────────────────────────────────────────────────────────────

type Step = "email" | "code" | "app";

function SignIn({ config, onSignedIn }: { config: Config; onSignedIn: () => Promise<void> }) {
  const [step, setStep] = useState<Step>(config.emailReady ? "email" : "app");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [devCode, setDevCode] = useState<string | null>(null);
  const turnstile = useTurnstile(config.turnstileSiteKey, step === "email");

  useEffect(() => {
    if (resendAt <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true); setMessage(null);
    const res = await api<Json & { minutes?: number; devCode?: string }>("/api/account/code", "POST", { email, turnstile: turnstile.token || undefined });
    setBusy(false);
    turnstile.reset();
    if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "Something went wrong." }); return; }
    setDevCode(res.data.devCode ?? null);
    setCode("");
    setStep("code");
    setResendAt(Date.now() + 30_000);
    setNow(Date.now());
    setMessage({ bad: false, text: `We sent a 6-digit code to ${email.trim()}. It works for ${res.data.minutes ?? 15} minutes.` });
  }

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMessage(null);
    const res = await api("/api/account/signin", "POST", { email, method: step === "app" ? "app" : "email", code, remember });
    setBusy(false);
    if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "Something went wrong." }); return; }
    await onSignedIn();
  }

  const keepSignedIn = (
    <label className="acct-check acct-keep">
      <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
      <span>
        Keep me signed in on this device for 90 days
        <small>Saves one sign-in cookie on this device and nothing else. Leave it unticked on a shared computer.</small>
      </span>
    </label>
  );

  const codeField = (label: string) => (
    <label className="acct-field">{label}
      <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric"
        autoComplete="one-time-code" pattern="\d{6}" placeholder="123456" required className="acct-code" autoFocus />
    </label>
  );

  return (
    <section className="acct-card acct-narrow">
      <h1>Sign in</h1>
      <p className="acct-muted">No password needed. New here? The same steps create your account.</p>
      <div aria-live="polite">{message && <p className={message.bad ? "acct-msg bad" : "acct-msg"}>{message.text}</p>}</div>
      {devCode && <p className="acct-msg">Local test only, no email service: your code is <strong>{devCode}</strong></p>}

      {step === "email" && (
        <form onSubmit={sendCode}>
          <label className="acct-field">Email
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" required placeholder="you@company.com" />
          </label>
          {config.turnstileSiteKey && <div ref={turnstile.ref} className="acct-bot" />}
          <button className="acct-btn" disabled={busy || !email.trim() || (!!config.turnstileSiteKey && !turnstile.token)}>{busy ? "Sending…" : "Email me a code"}</button>
          <button type="button" className="acct-link" onClick={() => { setStep("app"); setMessage(null); setCode(""); }}>Use my authenticator app instead</button>
        </form>
      )}

      {step === "code" && (
        <form onSubmit={signIn}>
          {codeField("Code from the email")}
          {keepSignedIn}
          <button className="acct-btn" disabled={busy || code.length !== 6}>{busy ? "Signing in…" : "Sign in"}</button>
          <div className="acct-row">
            <button type="button" className="acct-link" disabled={busy || now < resendAt}
              onClick={() => {
                // With the bot check on, the new code is requested from the email step (it needs a fresh check).
                if (config.turnstileSiteKey) { setStep("email"); setMessage({ bad: false, text: "Complete the check, then send a new code." }); }
                else void sendCode();
              }}>
              {now < resendAt ? `Send a new code in ${Math.ceil((resendAt - now) / 1000)} s` : "Send a new code"}
            </button>
            <button type="button" className="acct-link" onClick={() => { setStep("email"); setMessage(null); setCode(""); setDevCode(null); }}>Use a different email</button>
          </div>
        </form>
      )}

      {step === "app" && (
        <form onSubmit={signIn}>
          {!config.emailReady && <p className="acct-muted">Email codes aren&apos;t available right now; sign in with your authenticator app.</p>}
          <label className="acct-field">Email
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" required placeholder="you@company.com" />
          </label>
          {codeField("Code from your authenticator app")}
          {keepSignedIn}
          <button className="acct-btn" disabled={busy || !email.trim() || code.length !== 6}>{busy ? "Signing in…" : "Sign in"}</button>
          {config.emailReady && (
            <button type="button" className="acct-link" onClick={() => { setStep("email"); setMessage(null); setCode(""); }}>Email me a code instead</button>
          )}
          <p className="acct-muted acct-small">The app works once you have linked it from your account page after an email sign-in.</p>
        </form>
      )}
    </section>
  );
}

/** Cloudflare Turnstile, loaded only when a site key is configured. */
function useTurnstile(siteKey: string | null, active: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState("");
  useEffect(() => {
    if (!siteKey || !active || !ref.current) return;
    type TurnstileApi = { render: (el: HTMLElement, opts: Record<string, unknown>) => string; reset: (id: string) => void; remove: (id: string) => void };
    const w = window as unknown as { turnstile?: TurnstileApi };
    let cancelled = false;
    const render = () => {
      if (cancelled || !ref.current || !w.turnstile) return;
      widget.current = w.turnstile.render(ref.current, {
        sitekey: siteKey, action: "account-code",
        callback: (t: string) => setToken(t), "expired-callback": () => setToken(""), "error-callback": () => setToken(""),
      });
    };
    if (w.turnstile) render();
    else {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = render;
      document.head.appendChild(script);
    }
    return () => {
      cancelled = true;
      if (widget.current && w.turnstile) { try { w.turnstile.remove(widget.current); } catch { /* already gone */ } }
      widget.current = null;
      setToken("");
    };
  }, [siteKey, active]);
  return {
    ref, token,
    reset: () => {
      const w = window as unknown as { turnstile?: { reset: (id: string) => void } };
      if (widget.current && w.turnstile) { try { w.turnstile.reset(widget.current); } catch { /* ignore */ } }
      setToken("");
    },
  };
}

// ── A fresh code before sensitive changes ────────────────────────────────────

function FreshCode({ hasAuthenticator, onDone, onCancel }: { hasAuthenticator: boolean; onDone: () => void; onCancel: () => void }) {
  const [method, setMethod] = useState<"email" | "app" | null>(hasAuthenticator ? null : "email");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);

  async function send() {
    setBusy(true); setMessage(null);
    const res = await api<Json & { devCode?: string }>("/api/account/code", "POST", { purpose: "verify" });
    setBusy(false);
    if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "Something went wrong." }); return; }
    setSent(true); setDevCode(res.data.devCode ?? null);
    setMessage({ bad: false, text: "We emailed you a 6-digit code." });
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMessage(null);
    const res = await api("/api/account/verify", "POST", { method, code });
    setBusy(false);
    if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "Something went wrong." }); return; }
    onDone();
  }

  return (
    <div className="acct-fresh" role="group" aria-label="Confirm it's you">
      <strong>For your security, enter a new code first.</strong>
      <div aria-live="polite">{message && <p className={message.bad ? "acct-msg bad" : "acct-msg"}>{message.text}</p>}</div>
      {devCode && <p className="acct-msg">Local test only: your code is <strong>{devCode}</strong></p>}
      {method === null && (
        <div className="acct-row">
          <button type="button" className="acct-btn acct-btn--quiet" onClick={() => setMethod("app")}>Use my authenticator app</button>
          <button type="button" className="acct-btn acct-btn--quiet" onClick={() => setMethod("email")}>Email me a code</button>
        </div>
      )}
      {method === "email" && !sent && <button type="button" className="acct-btn" onClick={send} disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button>}
      {(method === "app" || (method === "email" && sent)) && (
        <form onSubmit={confirm} className="acct-inline">
          <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric"
            autoComplete="one-time-code" placeholder="123456" aria-label={method === "app" ? "Code from your authenticator app" : "Code from the email"} className="acct-code" autoFocus />
          <button className="acct-btn" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Confirm"}</button>
        </form>
      )}
      <button type="button" className="acct-link" onClick={onCancel}>Cancel</button>
    </div>
  );
}

/** Runs a sensitive request; if the server asks for a fresh code, shows FreshCode and retries after it. */
function useSensitive() {
  const [pending, setPending] = useState<null | (() => Promise<void>)>(null);
  const run = useCallback(async (action: () => Promise<{ ok: boolean; data: Json }>, after: () => Promise<void> | void, onError: (text: string) => void) => {
    const attempt = async () => {
      const res = await action();
      if (res.ok) { setPending(null); await after(); return; }
      if (res.data.needsCode) { setPending(() => attempt); return; }
      setPending(null);
      onError(res.data.error ?? "Something went wrong.");
    };
    await attempt();
  }, []);
  return { pending, run, cancel: () => setPending(null) };
}

// ── Signed in ────────────────────────────────────────────────────────────────

function Dashboard({ me, reload, onSignedOut }: { me: Me; reload: () => Promise<void>; onSignedOut: () => void }) {
  async function signOut(everywhere: boolean) {
    if (everywhere && !window.confirm("Sign out on every device, including this one?")) return;
    await api("/api/account/signout", "POST", { everywhere });
    onSignedOut();
  }
  return (
    <>
      <div className="acct-head">
        <div>
          <h1>Your account</h1>
          <p className="acct-muted">{me.member.displayName ? `${me.member.displayName} · ` : ""}{me.member.email}</p>
        </div>
        <button className="acct-btn acct-btn--quiet" onClick={() => signOut(false)}>Sign out</button>
      </div>
      <ProfileCard me={me} reload={reload} />
      <SecurityCard me={me} reload={reload} signOutEverywhere={() => signOut(true)} />
      <AlertsCard email={me.member.email} />
      <DeleteCard me={me} onDeleted={onSignedOut} />
    </>
  );
}

function ProfileCard({ me, reload }: { me: Me; reload: () => Promise<void> }) {
  const [name, setName] = useState(me.member.displayName ?? "");
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMessage(null);
    const res = await api("/api/account/me", "PATCH", { displayName: name });
    setBusy(false);
    setMessage(res.ok ? { bad: false, text: "Saved." } : { bad: true, text: res.data.error ?? "Something went wrong." });
    if (res.ok) await reload();
  }
  return (
    <section className="acct-card">
      <h2>Profile</h2>
      <form onSubmit={save} className="acct-inline">
        <label className="acct-field acct-grow">Display name <small>Shown with your posts once discussions open</small>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder="Jane D." />
        </label>
        <button className="acct-btn" disabled={busy || name === (me.member.displayName ?? "")}>{busy ? "Saving…" : "Save"}</button>
      </form>
      <div aria-live="polite">{message && <p className={message.bad ? "acct-msg bad" : "acct-msg"}>{message.text}</p>}</div>
      <p className="acct-muted acct-small">Member since {date(me.member.createdAt)}</p>
    </section>
  );
}

function SecurityCard({ me, reload, signOutEverywhere }: { me: Me; reload: () => Promise<void>; signOutEverywhere: () => void }) {
  const sensitive = useSensitive();
  const [linking, setLinking] = useState<{ key: string; uri: string; qr: string | null } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);

  async function startLink() {
    setMessage(null);
    await sensitive.run(
      async () => {
        const res = await api<Json & { key: string; uri: string }>("/api/account/authenticator", "POST", {});
        if (res.ok) {
          let qr: string | null = null;
          try { qr = await (await import("qrcode")).toDataURL(res.data.uri, { margin: 1, width: 220 }); } catch { qr = null; }
          setLinking({ key: res.data.key, uri: res.data.uri, qr });
          setCode("");
        }
        return res;
      },
      () => undefined,
      text => setMessage({ bad: true, text }),
    );
  }

  async function confirmLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMessage(null);
    const res = await api("/api/account/authenticator", "PUT", { code });
    setBusy(false);
    if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "Something went wrong." }); return; }
    setLinking(null);
    setMessage({ bad: false, text: "Authenticator app linked. Next time, sign in with its code." });
    await reload();
  }

  async function removeApp() {
    if (!window.confirm("Remove the authenticator app? You can still sign in with email codes.")) return;
    setMessage(null);
    await sensitive.run(
      () => api("/api/account/authenticator", "DELETE"),
      async () => { setMessage({ bad: false, text: "Authenticator app removed." }); await reload(); },
      text => setMessage({ bad: true, text }),
    );
  }

  const others = me.devices.filter(d => !d.current).length;
  return (
    <section className="acct-card">
      <h2>Sign-in and security</h2>
      <p className="acct-muted" style={{ marginBottom: 12 }}>
        {me.session.remember ? `This device stays signed in until ${date(me.session.expiresAt)}, and longer while you keep visiting.` : "This device signs out when you close the browser."}
      </p>

      <div className="acct-line">
        <div>
          <strong>Authenticator app</strong>
          <div className="acct-muted acct-small">{me.member.hasAuthenticator ? "Linked. Sign in with its 6-digit code, or with an email code." : "Optional. Sign in with a code from Google Authenticator, Microsoft Authenticator or similar, without waiting for email."}</div>
        </div>
        {me.member.hasAuthenticator
          ? <button className="acct-btn acct-btn--quiet" onClick={removeApp}>Remove</button>
          : !linking && <button className="acct-btn acct-btn--quiet" onClick={startLink}>Link an app</button>}
      </div>

      {sensitive.pending && (
        <FreshCode hasAuthenticator={me.member.hasAuthenticator}
          onDone={() => { const retry = sensitive.pending; if (retry) void retry(); }}
          onCancel={sensitive.cancel} />
      )}

      {linking && (
        <div className="acct-link-app">
          <ol>
            <li>Open your authenticator app and add an account by scanning this code.</li>
            <li>Type the 6-digit code the app shows.</li>
          </ol>
          <div className="acct-qr-row">
            {linking.qr ? <img src={linking.qr} alt="QR code for linking your authenticator app" width={220} height={220} /> : null}
            <div className="acct-small">
              <div className="acct-muted">Can&apos;t scan? Enter this key in the app:</div>
              <code className="acct-key">{linking.key.match(/.{1,4}/g)?.join(" ")}</code>
              <div className="acct-muted">Account: {me.member.email} · Time-based · 6 digits</div>
            </div>
          </div>
          <form onSubmit={confirmLink} className="acct-inline">
            <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric"
              autoComplete="one-time-code" placeholder="123456" aria-label="Code from your authenticator app" className="acct-code" />
            <button className="acct-btn" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Link app"}</button>
            <button type="button" className="acct-link" onClick={() => setLinking(null)}>Cancel</button>
          </form>
        </div>
      )}

      <div aria-live="polite">{message && <p className={message.bad ? "acct-msg bad" : "acct-msg"}>{message.text}</p>}</div>

      <h3>Signed-in devices</h3>
      <ul className="acct-devices">
        {me.devices.map((d, i) => (
          <li key={i}>
            <span>{deviceName(d.userAgent)}{d.current && <em> · this device</em>}</span>
            <span className="acct-muted acct-small">Active {date(d.lastSeenAt)}{d.remember ? " · remembered" : ""}</span>
          </li>
        ))}
      </ul>
      <button className="acct-btn acct-btn--quiet" onClick={signOutEverywhere}>
        Sign out on all devices{others ? ` (${others + 1})` : ""}
      </button>
    </section>
  );
}

// ── Alert choices ────────────────────────────────────────────────────────────

const CHANNEL: Record<string, string> = { telegram: "Telegram", ntfy: "ntfy", sms: "SMS", whatsapp: "WhatsApp" };
const STATUS: Record<string, string> = { approved: "Active", pending_approval: "Waiting for approval", pending_telegram_link: "Waiting for Telegram Start" };

function AlertsCard({ email }: { email: string }) {
  const [subs, setSubs] = useState<Subscription[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await api<Json & { subscriptions: Subscription[] }>("/api/account/alerts");
    if (res.ok) { setSubs(res.data.subscriptions); setError(null); } else setError(res.data.error ?? "Could not load your alerts.");
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <section className="acct-card">
      <h2>Your alerts</h2>
      {error ? <p className="acct-msg bad">{error}</p>
        : !subs ? <p className="acct-muted">Loading…</p>
        : subs.length === 0 ? (
          <p className="acct-muted">No alert subscriptions use {email}. <a href="/subscribe" style={{ color: ACCENT }}>Sign up for alerts</a> with this same email, and you can manage them here.</p>
        ) : subs.map(sub => <SubscriptionEditor key={sub.id} sub={sub} onChanged={load} />)}
    </section>
  );
}

function SubscriptionEditor({ sub, onChanged }: { sub: Subscription; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [cats, setCats] = useState(sub.categories);
  const [programs, setPrograms] = useState(sub.programs.length ? sub.programs : ALL_PROGRAM_KEYS);
  const [sources, setSources] = useState(sub.sources);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);

  const problem = cats.length === 0 ? "Pick at least one category."
    : sources.length === 0 ? "Pick at least one source."
    : cats.includes("sanctions") && programs.length === 0 ? "Pick at least one sanctions program." : null;

  async function save() {
    setBusy(true); setMessage(null);
    const res = await api("/api/account/alerts", "PATCH", {
      id: sub.id, categories: cats, sourceGroups: sources,
      programs: programs.length === ALL_PROGRAM_KEYS.length ? [] : programs,
    });
    setBusy(false);
    if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "Something went wrong." }); return; }
    setMessage({ bad: false, text: "Saved. The next alert uses these choices." });
    await onChanged();
  }

  async function stop() {
    const pending = sub.status !== "approved";
    if (!window.confirm(pending ? "Withdraw this alert request?" : "Stop these alerts? To start again you'll need to sign up and be approved again.")) return;
    const res = await api("/api/account/alerts", "DELETE", { id: sub.id });
    if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "Something went wrong." }); return; }
    await onChanged();
  }

  const toggle = (list: string[], key: string) => list.includes(key) ? list.filter(k => k !== key) : [...list, key];
  const summary = [
    ALERT_CATEGORIES.filter(c => sub.categories.includes(c.key)).map(c => c.label).join(", "),
    sub.programs.length ? `${sub.programs.length} program${sub.programs.length === 1 ? "" : "s"}` : "all programs",
    sub.sources.length === ALL_SOURCE_UNITS.length ? "all sources" : `${sub.sources.length} sources`,
  ].join(" · ");

  return (
    <div className="acct-sub">
      <div className="acct-line">
        <div>
          <strong>{CHANNEL[sub.channel] ?? sub.channel}</strong> <span className="acct-muted">{sub.contact}</span>
          <span className={sub.status === "approved" ? "acct-tag good" : "acct-tag"}>{STATUS[sub.status] ?? sub.status}</span>
          <div className="acct-muted acct-small">{summary}</div>
        </div>
        <button className="acct-btn acct-btn--quiet" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Close" : "Change"}</button>
      </div>
      {open && (
        <div className="acct-editor">
          <fieldset>
            <legend>Categories</legend>
            {ALERT_CATEGORIES.map(c => (
              <label key={c.key} className="acct-check"><input type="checkbox" checked={cats.includes(c.key)} onChange={() => setCats(toggle(cats, c.key))} />{c.label}</label>
            ))}
          </fieldset>

          {cats.includes("sanctions") && (
            <fieldset>
              <legend>Sanctions programs</legend>
              <label className="acct-check">
                <input type="checkbox" checked={programs.length === ALL_PROGRAM_KEYS.length}
                  onChange={e => setPrograms(e.target.checked ? ALL_PROGRAM_KEYS : [])} />All programs
              </label>
              <div className="acct-grid">
                {ALERT_PROGRAMS.map(p => (
                  <label key={p.key} className="acct-check" title={p.hint}>
                    <input type="checkbox" checked={programs.includes(p.key)} onChange={() => setPrograms(toggle(programs, p.key))} />
                    <span>{p.label}<small>{p.hint}</small></span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          <fieldset>
            <legend>Sources</legend>
            <div className="acct-row">
              <button type="button" className="acct-link" onClick={() => setSources(sourceUnitsFor(null))}>Government sources only</button>
              <button type="button" className="acct-link" onClick={() => setSources(ALL_SOURCE_UNITS)}>Everything, including news outlets</button>
            </div>
            {GROUPS.map(group => <SourceGroup key={group.key} group={group} selected={sources} onChange={setSources} />)}
          </fieldset>

          <div className="acct-row">
            <button className="acct-btn" onClick={save} disabled={busy || !!problem}>{busy ? "Saving…" : "Save choices"}</button>
            {problem && <span className="acct-muted">{problem}</span>}
            <button type="button" className="acct-link acct-danger" onClick={stop}>{sub.status === "approved" ? "Stop these alerts" : "Withdraw request"}</button>
          </div>
        </div>
      )}
      <div aria-live="polite">{message && <p className={message.bad ? "acct-msg bad" : "acct-msg"}>{message.text}</p>}</div>
    </div>
  );
}

function SourceGroup({ group, selected, onChange }: { group: AlertSourceGroupInfo; selected: string[]; onChange: (next: string[]) => void }) {
  const units = unitsOfGroup(group);
  const on = units.filter(u => selected.includes(u));
  const all = on.length === units.length;
  const some = on.length > 0 && !all;
  const order = ALL_SOURCE_UNITS;
  const set = (keys: string[], state: boolean) => {
    const next = new Set(selected);
    for (const k of keys) { if (state) next.add(k); else next.delete(k); }
    onChange(order.filter(u => next.has(u)));
  };
  return (
    <div className="acct-group">
      <label className="acct-check acct-group-head">
        <input type="checkbox" checked={all} ref={el => { if (el) el.indeterminate = some; }} onChange={() => set(units, !all)} />
        {group.label}{!group.government && <small>&nbsp;· news outlets, opt-in</small>}
      </label>
      {group.sources.length > 0 && (
        <div className="acct-subgroup">
          {group.sources.map(s => (
            <label key={s.key} className="acct-check"><input type="checkbox" checked={selected.includes(s.key)} onChange={() => set([s.key], !selected.includes(s.key))} />{s.label}</label>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Delete ───────────────────────────────────────────────────────────────────

function DeleteCard({ me, onDeleted }: { me: Me; onDeleted: () => void }) {
  const sensitive = useSensitive();
  const [message, setMessage] = useState<string | null>(null);
  async function remove() {
    if (!window.confirm("Delete your account? This signs you out everywhere and can't be undone.")) return;
    setMessage(null);
    await sensitive.run(() => api("/api/account/me", "DELETE"), () => onDeleted(), text => setMessage(text));
  }
  return (
    <section className="acct-card">
      <h2>Delete account</h2>
      <p className="acct-muted">Deletes your account and signs you out everywhere. Your forum profile and private messages are removed; forum posts stay, shown as from a deleted member. Alert subscriptions keep running until you stop them above.</p>
      {sensitive.pending
        ? <FreshCode hasAuthenticator={me.member.hasAuthenticator} onDone={() => { const retry = sensitive.pending; if (retry) void retry(); }} onCancel={sensitive.cancel} />
        : <button className="acct-btn acct-btn--danger" onClick={remove}>Delete my account</button>}
      {message && <p className="acct-msg bad">{message}</p>}
    </section>
  );
}

const ACCOUNT_CSS = `
.acct{max-width:760px;margin:0 auto;padding:36px 20px 64px;display:grid;gap:18px}
.acct h1{font-family:"Playfair Display",serif;font-weight:900;font-size:30px;margin:0 0 6px}
.acct h2{font-size:18px;margin:0 0 12px}
.acct h3{font-size:14px;margin:20px 0 8px;text-transform:uppercase;letter-spacing:.04em;color:${MUTED}}
.acct-card{border:1px solid ${RULE};border-radius:8px;padding:22px 24px;background:#fff}
.acct-narrow{max-width:460px;width:100%;margin:0 auto}
.acct-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}
.acct-muted{color:${MUTED};line-height:1.5;margin:0}
.acct-small{font-size:13px}
.acct-field{display:grid;gap:6px;font-size:14px;font-weight:500;margin:16px 0 0}
.acct-field small{font-weight:400;color:${MUTED}}
.acct-field input,.acct-inline input{padding:10px 12px;border:1px solid #ccc;border-radius:4px;font:inherit;font-size:15px;font-weight:400;width:100%;box-sizing:border-box}
.acct-code{letter-spacing:4px;font-family:ui-monospace,Menlo,Consolas,monospace!important;max-width:160px}
.acct-btn{margin-top:16px;padding:10px 18px;border-radius:4px;border:1px solid ${ACCENT};background:${ACCENT};color:#fff;font:inherit;font-size:15px;font-weight:500;cursor:pointer}
.acct-btn:disabled{opacity:.55;cursor:default}
.acct-btn--quiet{background:#fff;color:${INK};border-color:#ccc;margin-top:0}
.acct-btn--danger{background:#fff;color:#b91c1c;border-color:#fca5a5}
.acct-link{background:none;border:none;color:${ACCENT};text-decoration:underline;cursor:pointer;padding:0;font:inherit;font-size:14px;margin-top:14px;display:block}
.acct-link:disabled{color:${MUTED};text-decoration:none;cursor:default}
.acct-danger{color:#b91c1c}
.acct-row{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center}
.acct-row .acct-link{display:inline;margin-top:12px}
.acct-row .acct-btn{margin-top:12px}
.acct-inline{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-top:12px}
.acct-inline .acct-btn{margin-top:0}
.acct-inline .acct-link{margin-top:0}
.acct-grow{flex:1;min-width:220px;margin-top:0}
.acct-check{display:flex;gap:9px;align-items:flex-start;font-size:14px;cursor:pointer;line-height:1.4;margin:6px 0}
.acct-check input{margin-top:3px}
.acct-check small{display:block;color:${MUTED};font-size:12px}
.acct-keep{margin-top:16px}
.acct-msg{background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;padding:10px 12px;margin:14px 0 0;font-size:14px;line-height:1.45}
.acct-msg.bad{background:#fef2f2;border-color:#fecaca}
.acct-bot{margin-top:14px;min-height:65px}
.acct-line{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:12px 0;border-top:1px solid ${RULE}}
.acct-fresh{border:1px solid #fcd34d;background:#fffbeb;border-radius:6px;padding:14px 16px;margin:10px 0}
.acct-link-app{border:1px solid ${RULE};border-radius:6px;padding:14px 16px;margin:10px 0}
.acct-link-app ol{margin:0 0 8px;padding-left:20px;line-height:1.6;font-size:14px}
.acct-qr-row{display:flex;flex-wrap:wrap;gap:18px;align-items:center}
.acct-key{display:block;font-size:15px;letter-spacing:1px;margin:6px 0;word-break:break-all}
.acct-devices{list-style:none;padding:0;margin:0 0 14px}
.acct-devices li{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid ${RULE};font-size:14px}
.acct-devices em{font-style:normal;color:${MUTED}}
.acct-sub{border-top:1px solid ${RULE}}
.acct-sub:first-of-type{border-top:0}
.acct-tag{display:inline-block;margin-left:8px;font-size:12px;padding:1px 8px;border-radius:999px;background:#f3f4f6;color:${MUTED}}
.acct-tag.good{background:#ecfdf5;color:#047857}
.acct-editor{padding:4px 0 12px}
.acct-editor fieldset{border:1px solid ${RULE};border-radius:6px;padding:10px 14px;margin:12px 0 0}
.acct-editor legend{font-size:14px;font-weight:600;padding:0 6px}
.acct-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:0 16px}
.acct-group{padding:6px 0;border-top:1px solid #f3f4f6}
.acct-group-head{font-weight:600}
.acct-group-head small{display:inline;font-weight:400}
.acct-subgroup{display:flex;flex-wrap:wrap;gap:0 18px;padding-left:24px}
@media (max-width:560px){.acct-card{padding:18px 16px}.acct-line{flex-direction:column;align-items:flex-start}.acct-head{flex-direction:column}}
`;
