"use client";
/**
 * Shared building blocks for the admin console (/admin).
 *
 * Visual language follows the JapanLane admin ("modern, Stripe-like"):
 * light surfaces, one blue accent, Segoe UI system type, a fixed left sidebar
 * on desktop, one metrics strip, white cards and plain tables.
 * Everything is scoped under `.adm` so it can't leak into the public site.
 */
import type { ReactNode } from "react";

// ── API helper ───────────────────────────────────────────────────────────────

export class AdminApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** fetch() with the admin secret header; throws AdminApiError with the server's message. */
export async function adminFetch<T = any>(secret: string, url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("x-admin-secret", secret);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetch(url, { ...init, headers, cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = res.status === 401 ? "Incorrect admin password." : (data?.error ?? `Request failed (HTTP ${res.status})`);
    throw new AdminApiError(message, res.status);
  }
  return data as T;
}

// ── Formatting ───────────────────────────────────────────────────────────────

export const fmtInt = (n: number | null | undefined) =>
  n === null || n === undefined || Number.isNaN(n) ? "—" : n.toLocaleString("en-US");

export function timeAgo(iso?: string | number | null): string {
  if (!iso) return "—";
  const t = typeof iso === "number" ? iso : Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export const fmtEastern = (t: number | string | Date) =>
  new Date(t).toLocaleString("en-US", {
    timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit",
  }) + " ET";

export function flag(cc: string): string {
  if (!/^[A-Za-z]{2}$/.test(cc)) return "🏳️";
  return cc.toUpperCase().replace(/./g, c => String.fromCodePoint(127397 + c.charCodeAt(0)));
}

// ── Components ───────────────────────────────────────────────────────────────

export function PageHeader({ eyebrow, title, description, actions }: {
  eyebrow?: string; title: string; description?: ReactNode; actions?: ReactNode;
}) {
  return (
    <div className="adm-pagehead">
      <div>
        {eyebrow && <div className="adm-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p className="adm-lede">{description}</p>}
      </div>
      {actions && <div className="adm-actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, description, actions, children, flush }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; flush?: boolean;
}) {
  return (
    <section className={`adm-card${flush ? " adm-card--flush" : ""}`}>
      {(title || actions) && (
        <div className="adm-card-head">
          <div>
            {title && <h2>{title}</h2>}
            {description && <p className="adm-muted">{description}</p>}
          </div>
          {actions && <div className="adm-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export interface MetricItem { label: string; value: ReactNode; hint?: ReactNode; tone?: "good" | "warn" | "bad" }

export function Metrics({ items }: { items: MetricItem[] }) {
  return (
    <div className="adm-metrics" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map(m => (
        <div key={m.label} className="adm-metric">
          <small>{m.label}</small>
          <strong className={m.tone ? `adm-tone-${m.tone}` : undefined}>{m.value}</strong>
          {m.hint && <span className="adm-muted adm-metric-hint">{m.hint}</span>}
        </div>
      ))}
    </div>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "good" | "warn" | "bad" | "neutral" | "accent"; children: ReactNode }) {
  return <span className={`adm-badge adm-badge--${tone}`}>{children}</span>;
}

export function Notice({ tone = "info", children }: { tone?: "info" | "good" | "warn" | "bad"; children: ReactNode }) {
  return <div className={`adm-notice adm-notice--${tone}`} role={tone === "bad" ? "alert" : "status"}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="adm-empty">{children}</p>;
}

export interface TabItem { key: string; label: string; count?: number | null; tone?: "warn" }

/**
 * Subsection tabs across the right panel. Keyboard: Left/Right/Home/End move
 * between tabs (WAI-ARIA tabs pattern); the panel below is labelled by the tab.
 */
export function Tabs({ tabs, active, onChange, label }: { tabs: TabItem[]; active: string; onChange: (key: string) => void; label: string }) {
  const move = (index: number) => {
    const next = tabs[(index + tabs.length) % tabs.length];
    onChange(next.key);
    requestAnimationFrame(() => document.getElementById(`adm-tab-${next.key}`)?.focus());
  };
  return (
    <div className="adm-tabs" role="tablist" aria-label={label}>
      {tabs.map((t, i) => (
        <button key={t.key} id={`adm-tab-${t.key}`} role="tab" type="button"
          aria-selected={active === t.key} aria-controls="adm-tabpanel" tabIndex={active === t.key ? 0 : -1}
          onClick={() => onChange(t.key)}
          onKeyDown={e => {
            if (e.key === "ArrowRight") { e.preventDefault(); move(i + 1); }
            else if (e.key === "ArrowLeft") { e.preventDefault(); move(i - 1); }
            else if (e.key === "Home") { e.preventDefault(); move(0); }
            else if (e.key === "End") { e.preventDefault(); move(tabs.length - 1); }
          }}>
          {t.label}
          {t.count !== undefined && t.count !== null && <span className={`adm-tab-count${t.tone === "warn" && t.count > 0 ? " warn" : ""}`}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({ tab, children }: { tab: string; children: ReactNode }) {
  return <div id="adm-tabpanel" role="tabpanel" aria-labelledby={`adm-tab-${tab}`} className="adm-tabpanel">{children}</div>;
}

export function Spinner() {
  return <span className="adm-spinner" aria-hidden="true" />;
}

// ── Styles ───────────────────────────────────────────────────────────────────

export const ADMIN_CSS = `
.adm{--ink:#1a2236;--ink-2:#414b61;--muted:#667085;--line:#e4e8ee;--line-strong:#d3d9e2;--bg:#f6f8fb;--surface:#fff;
 --accent:#175cf1;--accent-ink:#1347c4;--accent-soft:#eef3ff;--good:#067647;--good-soft:#ecfdf3;--warn:#b54708;--warn-soft:#fffaeb;
 --bad:#b42318;--bad-soft:#fef3f2;--radius:8px;--radius-lg:12px;--shadow:0 1px 3px rgba(16,24,40,.06),0 1px 2px rgba(16,24,40,.04);
 --sidebar:252px;--topbar:60px;
 position:fixed;inset:0;z-index:100;overflow:auto;background:var(--bg);color:var(--ink);
 font:14.5px/1.55 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
.adm *{box-sizing:border-box}
.adm a{color:var(--accent-ink)}
.adm h1{font-size:26px;line-height:1.25;letter-spacing:-.5px;font-weight:700;margin:2px 0 6px}
.adm h2{font-size:16.5px;line-height:1.35;letter-spacing:-.2px;font-weight:650;margin:0}
.adm h3{font-size:14.5px;font-weight:650;margin:0 0 8px}
.adm-eyebrow{font-size:12px;font-weight:600;color:var(--muted)}
.adm-muted{color:var(--muted);font-size:13.5px;margin:2px 0 0}
.adm-lede{color:var(--ink-2);max-width:820px;margin:0}
.adm-tone-good{color:var(--good)!important}.adm-tone-warn{color:var(--warn)!important}.adm-tone-bad{color:var(--bad)!important}

/* top bar */
.adm-top{position:sticky;top:0;z-index:40;height:var(--topbar);display:flex;align-items:center;gap:16px;padding:0 20px;background:var(--surface);border-bottom:1px solid var(--line)}
.adm-brand{font-size:18px;font-weight:700;letter-spacing:-.4px;display:flex;align-items:center;gap:10px;color:var(--ink);text-decoration:none}
.adm-brand small{font-size:10px;letter-spacing:1.2px;font-weight:700;background:var(--accent-soft);color:var(--accent-ink);padding:3px 7px;border-radius:5px}
.adm-top-right{margin-left:auto;display:flex;align-items:center;gap:8px}
.adm-top-note{font-size:12.5px;color:var(--muted)}

/* layout */
.adm-shell{display:block}
.adm-side{background:#fbfcfd;border-right:1px solid var(--line);padding:16px 12px 24px}
.adm-side-group{font-size:11.5px;font-weight:650;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin:14px 10px 6px}
.adm-nav{display:flex;flex-direction:column;gap:1px}
.adm-nav button{display:flex;align-items:center;gap:10px;width:100%;text-align:left;border:0;background:transparent;color:var(--ink-2);
 font:inherit;font-size:14px;font-weight:560;padding:7px 10px;border-radius:6px;cursor:pointer;min-height:36px}
.adm-nav button:hover{background:#f2f4f7;color:var(--ink)}
.adm-nav button[aria-current=page]{background:var(--accent-soft);color:var(--accent-ink)}
.adm-nav svg{width:17px;height:17px;flex:0 0 17px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.adm-nav .adm-count{margin-left:auto;font-size:11.5px;font-weight:650;background:var(--warn-soft);color:var(--warn);border-radius:10px;padding:0 7px}
.adm-main{padding:28px 40px 64px;min-width:0}
.adm-main>*{max-width:1180px}
@media (min-width:1000px){
 .adm-side{position:fixed;top:var(--topbar);left:0;bottom:0;width:var(--sidebar);overflow-y:auto}
 .adm-main{margin-left:var(--sidebar)}
}
@media (max-width:999px){
 .adm-side{padding:8px 12px;position:sticky;top:var(--topbar);z-index:30;border-right:0;border-bottom:1px solid var(--line);
  display:flex;gap:4px;overflow-x:auto;scrollbar-width:none}
 .adm-side>div{display:contents}
 .adm-side-group{display:none}
 .adm-nav{flex-direction:row;flex-wrap:nowrap;gap:4px}
 .adm-nav button{width:auto;white-space:nowrap;flex:0 0 auto}
 .adm-main{padding:20px 16px 48px}
 .adm-top-note{display:none}
}

/* page header */
.adm-pagehead{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:20px}
.adm-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}

/* surfaces */
.adm-card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-lg);box-shadow:var(--shadow);padding:20px 22px;margin-bottom:20px}
.adm-card--flush{padding:0;overflow:hidden}
.adm-card--flush>.adm-card-head{padding:18px 22px 14px}
.adm-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap}
.adm-grid{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));align-items:start}
.adm-grid>.adm-card{margin-bottom:0}
.adm-stack{display:grid;gap:20px}
.adm-stack>.adm-card{margin-bottom:0}

/* metrics strip */
.adm-metrics{display:grid;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-lg);box-shadow:var(--shadow);overflow:hidden;margin-bottom:22px}
.adm-metric{padding:16px 20px;border-left:1px solid var(--line);min-width:0}
.adm-metric:first-child{border-left:0}
.adm-metric small{display:block;font-size:13px;font-weight:550;color:var(--muted)}
.adm-metric strong{display:block;font-size:25px;line-height:1.2;font-weight:650;letter-spacing:-.5px;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.adm-metric-hint{display:block;font-size:12.5px;margin-top:2px}
@media (max-width:999px){.adm-metrics{grid-template-columns:repeat(2,minmax(0,1fr))!important}
 .adm-metric{border-left:0;border-top:1px solid var(--line)}.adm-metric:nth-child(-n+2){border-top:0}.adm-metric:nth-child(even){border-left:1px solid var(--line)}}

/* controls */
.adm button.adm-btn{font:inherit;font-size:14px;font-weight:600;border-radius:6px;padding:7px 14px;min-height:36px;cursor:pointer;border:1px solid var(--accent);
 background:var(--accent);color:#fff;box-shadow:0 1px 1px rgba(16,24,40,.08);display:inline-flex;align-items:center;gap:8px;transition:background-color .12s,border-color .12s}
.adm button.adm-btn:hover:not(:disabled){background:var(--accent-ink);border-color:var(--accent-ink)}
.adm button.adm-btn--secondary{background:var(--surface);color:var(--ink);border-color:var(--line-strong)}
.adm button.adm-btn--secondary:hover:not(:disabled){background:#f8f9fb;border-color:#c3cad5;color:var(--ink)}
.adm button.adm-btn--danger{background:var(--surface);color:var(--bad);border-color:#f4c7c3}
.adm button.adm-btn--danger:hover:not(:disabled){background:var(--bad-soft);border-color:var(--bad);color:var(--bad)}
.adm button.adm-btn--small{min-height:30px;padding:4px 10px;font-size:13px}
.adm button:disabled{opacity:.55;cursor:default}
.adm button:focus-visible,.adm a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.adm input,.adm select,.adm textarea{font:inherit;font-size:14px;border:1px solid var(--line-strong);border-radius:6px;padding:8px 11px;background:var(--surface);color:var(--ink);min-height:38px}
.adm input[type=checkbox]{min-height:0;accent-color:var(--accent);width:16px;height:16px}
.adm input:focus,.adm select:focus,.adm textarea:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(23,92,241,.18)}
.adm label.adm-field{display:grid;gap:6px;font-size:13.5px;font-weight:560;color:var(--ink-2)}
.adm label.adm-field small{font-weight:400}
.adm-form{display:grid;gap:16px;max-width:640px}
.adm-row{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}
.adm-check{display:flex;align-items:center;gap:9px;font-size:14px;color:var(--ink-2);cursor:pointer}
.adm-chips{display:flex;flex-wrap:wrap;gap:6px}
.adm-chip{font:inherit;font-size:13.5px;font-weight:560;padding:6px 12px;border-radius:999px;border:1px solid var(--line-strong);background:var(--surface);color:var(--ink-2);cursor:pointer}
.adm-chip[aria-pressed=true]{background:var(--accent-soft);border-color:#c9d8fd;color:var(--accent-ink)}
.adm-chip[aria-pressed=mixed]{background:var(--surface);border-style:dashed;border-color:#9db6f5;color:var(--accent-ink)}
.adm-chip--group{font-weight:640;white-space:nowrap}
.adm-srcgroups{display:grid}
.adm-srcgroup{display:grid;grid-template-columns:280px 1fr;gap:8px 14px;align-items:start;padding:10px 0;border-top:1px solid var(--line)}
.adm-srcgroup:first-child{border-top:0;padding-top:0}
.adm-srcnote{font-size:12px;margin:4px 0 0 4px}
@media (max-width:700px){.adm-srcgroup{grid-template-columns:1fr}}
.adm-seg{display:inline-flex;border:1px solid var(--line-strong);border-radius:7px;overflow:hidden}
.adm-seg button{font:inherit;font-size:13px;font-weight:560;padding:6px 12px;border:0;background:var(--surface);color:var(--ink-2);cursor:pointer;border-left:1px solid var(--line-strong)}
.adm-seg button:first-child{border-left:0}
.adm-seg button[aria-pressed=true]{background:var(--accent-soft);color:var(--accent-ink)}

/* tables */
.adm-table-wrap{overflow-x:auto}
.adm table{width:100%;border-collapse:collapse;font-size:13.5px}
.adm th{font-size:12px;font-weight:600;color:var(--muted);letter-spacing:.2px;text-align:left;padding:10px 14px;border-bottom:1px solid var(--line);background:#fafbfc;white-space:nowrap}
.adm td{padding:11px 14px;border-bottom:1px solid #eef1f5;vertical-align:top}
.adm tbody tr:last-child td{border-bottom:0}
.adm tbody tr:hover td{background:#fafbfd}
.adm td.num,.adm th.num{text-align:right;font-variant-numeric:tabular-nums}
.adm td.nowrap{white-space:nowrap}
.adm-bar{height:6px;border-radius:3px;background:#e9eef8;overflow:hidden;min-width:60px}
.adm-bar>span{display:block;height:100%;background:var(--accent);border-radius:3px}

/* badges, notices */
.adm-badge{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600;border-radius:999px;padding:2px 9px;white-space:nowrap}
.adm-badge::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.85}
.adm-badge--good{background:var(--good-soft);color:var(--good)}
.adm-badge--warn{background:var(--warn-soft);color:var(--warn)}
.adm-badge--bad{background:var(--bad-soft);color:var(--bad)}
.adm-badge--neutral{background:#f2f4f7;color:var(--ink-2)}
.adm-badge--accent{background:var(--accent-soft);color:var(--accent-ink)}
.adm-notice{border-radius:var(--radius);font-size:14px;padding:11px 15px;margin:0 0 16px;border:1px solid}
.adm-notice--info{background:#f5f8ff;border-color:#dbe4fb;color:var(--ink-2)}
.adm-notice--good{background:var(--good-soft);border-color:#abefc6;color:var(--good)}
.adm-notice--warn{background:var(--warn-soft);border-color:#fedf89;color:var(--warn)}
.adm-notice--bad{background:var(--bad-soft);border-color:#fecdca;color:var(--bad)}
.adm-empty{color:var(--muted);font-size:14px;padding:18px 0;margin:0;text-align:center}
.adm-kv{display:grid;grid-template-columns:auto 1fr;gap:8px 18px;margin:0;font-size:14px}
.adm-kv dt{color:var(--muted)}.adm-kv dd{margin:0;color:var(--ink);min-width:0;overflow-wrap:anywhere}
.adm-spinner{width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;display:inline-block;animation:adm-spin .7s linear infinite}
@keyframes adm-spin{to{transform:rotate(360deg)}}

/* subsection tabs */
.adm-tabs{display:flex;gap:2px;border-bottom:1px solid var(--line);margin:4px 0 20px;overflow-x:auto;scrollbar-width:none}
.adm-tabs button{font:inherit;font-size:14px;font-weight:560;color:var(--muted);background:transparent;border:0;border-bottom:2px solid transparent;
 padding:9px 14px 10px;margin-bottom:-1px;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:7px;border-radius:6px 6px 0 0}
.adm-tabs button:hover{color:var(--ink);background:#f2f4f7}
.adm-tabs button[aria-selected=true]{color:var(--accent-ink);border-bottom-color:var(--accent);font-weight:650;background:transparent}
.adm-tab-count{font-size:11.5px;font-weight:650;background:#eef1f5;color:var(--ink-2);border-radius:10px;padding:0 7px;line-height:18px}
.adm-tab-count.warn{background:var(--warn-soft);color:var(--warn)}
.adm-tabpanel{min-height:200px}
.adm-toolbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}

/* chart */
.adm-chart{display:flex;align-items:flex-end;gap:3px;height:160px;padding:8px 0 0;border-bottom:1px solid var(--line)}
.adm-chart-col{flex:1 1 0;min-width:3px;display:flex;flex-direction:column;justify-content:flex-end;height:100%;position:relative}
.adm-chart-col span{display:block;border-radius:3px 3px 0 0;background:var(--accent)}
.adm-chart-col span.u{background:#9bb8f8;position:absolute;bottom:0;left:22%;right:22%}
.adm-chart-col:hover span{opacity:.8}
.adm-chart-axis{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:6px}
.adm-legend{display:flex;gap:14px;font-size:12.5px;color:var(--muted)}
.adm-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}

/* sign-in */
.adm-signin{min-height:100%;display:grid;place-items:center;padding:24px}
.adm-signin .adm-card{width:100%;max-width:400px;padding:28px}
.adm-signin form{display:grid;gap:12px;margin-top:16px}
`;
