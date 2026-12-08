"use client";
/**
 * Small building blocks shared by the forum pages: avatars and author names,
 * times, pagers, dialogs, the post editor and the report dialog.
 */
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LIMITS, REPORT_REASONS } from "@/src/lib/forum-rules";
import Markup from "./Markup";
import { ago, api, fullDate, type Author } from "./api";

const COLORS = ["#b91c1c", "#1d4ed8", "#047857", "#7c3aed", "#b45309", "#0e7490", "#be185d", "#4d7c0f", "#374151"];

export function Avatar({ handle, size = 36 }: { handle: string | null; size?: number }) {
  const name = handle ?? "";
  let hash = 0;
  for (const ch of name.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const letters = name.replace(/[^A-Za-z0-9]/g, "").slice(0, 2) || "?";
  return (
    <span className="fm-av" aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background: handle ? COLORS[hash % COLORS.length] : "#9ca3af" }}>
      {letters}
    </span>
  );
}

export function Rank({ author }: { author: Pick<Author, "trust" | "rank"> }) {
  return <span className={`fm-rank r${author.trust}`} title={`Trust level ${author.trust}`}>{author.rank}</span>;
}

/** Name, rank and badges; "Deleted member" when the account is gone. */
export function AuthorName({ author, avatar = 0, rank = true }: { author: Author; avatar?: number; rank?: boolean }) {
  if (!author.handle) {
    return <span className="fm-author">{avatar > 0 && <Avatar handle={null} size={avatar} />}<span className="fm-muted">Deleted member</span></span>;
  }
  return (
    <span className="fm-author">
      {avatar > 0 && <Avatar handle={author.handle} size={avatar} />}
      <Link href={`/forum/u/${encodeURIComponent(author.handle)}`}>{author.handle}</Link>
      {author.role !== "member" && <span className="fm-role">{author.role === "admin" ? "Admin" : "Moderator"}</span>}
      {author.verified && <span className="fm-verified" title={author.verified}>✓ Verified</span>}
      {rank && author.role === "member" && <Rank author={author} />}
    </span>
  );
}

export function Time({ s }: { s: number | null | undefined }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 60000); return () => clearInterval(t); }, []);
  if (!s) return null;
  return <time dateTime={new Date(s * 1000).toISOString()} title={fullDate(s)}>{ago(s)}</time>;
}

export function Spinner({ label }: { label?: string }) {
  return <span role="status"><span className="fm-spin" aria-hidden="true" />{label ? <span style={{ marginLeft: 8 }}>{label}</span> : <span className="sr-only" style={{ position: "absolute", left: -9999 }}>Loading</span>}</span>;
}

export function Loading() {
  return <p className="fm-empty"><Spinner label="Loading…" /></p>;
}

export type Message = { bad: boolean; text: string } | null;

export function Msg({ m }: { m: Message }) {
  if (!m) return null;
  return <p className={`fm-msg${m.bad ? " bad" : ""}`} role={m.bad ? "alert" : "status"}>{m.text}</p>;
}

export function Pager({ page, pages, href }: { page: number; pages: number; href: (p: number) => string }) {
  if (pages <= 1) return null;
  const nums = new Set([1, pages, page - 1, page, page + 1].filter(p => p >= 1 && p <= pages));
  const list = [...nums].sort((a, b) => a - b);
  const out: ReactNode[] = [];
  list.forEach((p, i) => {
    if (i > 0 && p - list[i - 1] > 1) out.push(<span key={`gap${p}`} style={{ border: 0 }}>…</span>);
    out.push(p === page ? <span key={p} aria-current="page">{p}</span> : <Link key={p} href={href(p)}>{p}</Link>);
  });
  return (
    <nav className="fm-pager" aria-label="Pages">
      {page > 1 && <Link href={href(page - 1)}>‹ Prev</Link>}
      {out}
      {page < pages && <Link href={href(page + 1)}>Next ›</Link>}
    </nav>
  );
}

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const first = box.current?.querySelector<HTMLElement>("input,textarea,select,button");
    first?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fm-modal-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="fm-modal" role="dialog" aria-modal="true" aria-label={title} ref={box}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/**
 * Asks for a reason (and optionally a number of days) before a staff action.
 * onConfirm returns an error message to show, or null when done.
 */
export function AskModal({ title, intro, confirm, danger, reason = true, reasonRequired = true, reasonLabel = "Reason (the member sees this)", days, onConfirm, onClose }: {
  title: string; intro?: ReactNode; confirm: string; danger?: boolean; reason?: boolean; reasonRequired?: boolean; reasonLabel?: string;
  days?: { max: number; initial: number; label: string };
  onConfirm: (reason: string, days: number) => Promise<string | null>; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [n, setN] = useState(days?.initial ?? 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={title} onClose={onClose}>
      {intro && <div className="fm-muted fm-small">{intro}</div>}
      <form onSubmit={async e => {
        e.preventDefault();
        setBusy(true); setError(null);
        const failure = await onConfirm(text.trim(), n);
        setBusy(false);
        if (failure) setError(failure); else onClose();
      }}>
        {days && (
          <label className="fm-field">{days.label}
            <input type="number" min={1} max={days.max} value={n} onChange={e => setN(Number(e.target.value))} />
          </label>
        )}
        {reason && (
          <label className="fm-field">{reasonLabel}
            <input type="text" maxLength={LIMITS.reasonMax} value={text} onChange={e => setText(e.target.value)} required={reasonRequired} />
          </label>
        )}
        {error && <p className="fm-msg bad" role="alert">{error}</p>}
        <div className="fm-actions" style={{ marginTop: 16 }}>
          <button className={`fm-btn${danger ? " danger" : ""}`} disabled={busy || (reason && reasonRequired && text.trim().length < 3)}>{busy ? "Working…" : confirm}</button>
          <button type="button" className="fm-btn quiet" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

/** The post editor: write, preview, and a one-line formatting hint. */
export function Composer({ value, onChange, placeholder, autoFocus, id, label = "Post" }: {
  value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; id?: string; label?: string;
}) {
  const [preview, setPreview] = useState(false);
  return (
    <div>
      <div className="fm-composer">
        <div className="fm-composer-tabs" role="tablist" aria-label={`${label} editor`}>
          <button type="button" role="tab" aria-selected={!preview} onClick={() => setPreview(false)}>Write</button>
          <button type="button" role="tab" aria-selected={preview} onClick={() => setPreview(true)}>Preview</button>
          <span>{value.length > LIMITS.bodyMax * 0.9 ? `${value.length.toLocaleString()} / ${LIMITS.bodyMax.toLocaleString()}` : ""}</span>
        </div>
        {preview
          ? <div className="fm-preview">{value.trim() ? <Markup text={value} /> : <p className="fm-muted">Nothing to preview yet.</p>}</div>
          : <textarea id={id} aria-label={label} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} maxLength={LIMITS.bodyMax} />}
      </div>
      <p className="fm-help"><code>**bold**</code> <code>*italic*</code> <code>&gt; quote</code> <code>- list</code> <code>`code`</code> · paste links as they are · <code>@name</code> mentions a member</p>
    </div>
  );
}

/** "Report" link that opens the report dialog for a post, message or member. */
export function ReportButton({ type, id, label = "Report" }: { type: "post" | "message" | "member"; id: string | number; label?: string }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="fm-link" onClick={() => setOpen(true)} disabled={!!done}>{done ?? label}</button>
      {open && <ReportModal type={type} id={id} onClose={() => setOpen(false)} onDone={text => { setDone(text); setOpen(false); }} />}
    </>
  );
}

function ReportModal({ type, id, onClose, onDone }: { type: string; id: string | number; onClose: () => void; onDone: (text: string) => void }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const what = type === "post" ? "post" : type === "message" ? "message" : "member";
  return (
    <Modal title={`Report this ${what}`} onClose={onClose}>
      <p className="fm-muted fm-small" style={{ margin: "0 0 8px" }}>
        Moderators review reports within 24 hours. {type === "message" ? "They will see this message and the five before it, nothing else from your conversation." : "The member isn't told who reported them."}
      </p>
      <form onSubmit={async e => {
        e.preventDefault();
        setBusy(true); setError(null);
        const res = await api<{ already?: boolean; hidden?: boolean }>("/api/forum/reports", "POST", { type, id, reason, note });
        setBusy(false);
        if (!res.ok) { setError(res.data.error ?? "Could not send the report."); return; }
        onDone(res.data.already ? "Already reported" : res.data.hidden ? "Reported and hidden for review" : "Reported. Thank you");
      }}>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="fm-small" style={{ fontWeight: 600, marginBottom: 4 }}>What's wrong?</legend>
          {REPORT_REASONS.map(r => (
            <label key={r.key} className="fm-radio">
              <input type="radio" name="reason" value={r.key} checked={reason === r.key} onChange={() => setReason(r.key)} />
              {r.label}
            </label>
          ))}
        </fieldset>
        <label className="fm-field">Anything the moderators should know?{reason === "other" ? "" : " (optional)"}
          <textarea value={note} onChange={e => setNote(e.target.value)} maxLength={LIMITS.noteMax} style={{ minHeight: 80 }} />
        </label>
        {error && <p className="fm-msg bad" role="alert">{error}</p>}
        <div className="fm-actions" style={{ marginTop: 16 }}>
          <button className="fm-btn" disabled={busy || !reason}>{busy ? "Sending…" : "Send report"}</button>
          <button type="button" className="fm-btn quiet" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}
