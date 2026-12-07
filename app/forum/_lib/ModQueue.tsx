"use client";
/**
 * The staff queue: reports grouped by what was reported, appeals, members
 * waiting for approval and the staff log. Used by /forum/moderation (staff
 * signed in as members) and by Admin → Forum (the admin password), which
 * pass their own `call` for the API.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { MOD_LIMITS } from "@/src/lib/forum-rules";
import Markup from "./Markup";
import { FORUM_CSS } from "./styles";
import { ago, fullDate, type Author } from "./api";
import { AskModal, AuthorName, Loading, Msg, type Message } from "./ui";

export type Call = (url: string, method?: string, body?: unknown) => Promise<any>;

interface ReportItem { id: number; reason: string; reasonLabel: string; note: string | null; reporter: string; weight: number; createdAt: number }
interface Group {
  targetType: "post" | "message" | "member"; targetId: string; weight: number; firstAt: number; reports: ReportItem[];
  content: null | Record<string, any>;
}
interface Appeal {
  id: number; handle: string | null; note: string; createdAt: number; canDecide: boolean;
  action: { id: number; action: string; actorName: string; reason: string | null; targetType: string | null; targetId: string | null; createdAt: number };
}
interface Pending { memberId: string; handle: string; joinedAt: number; email: string | null }
export interface LogEntry { id: number; actor: string; action: string; targetType: string | null; targetId: string | null; member: string | null; reason: string | null; detail: any; createdAt: number }
interface Queue { reports: Group[]; appeals: Appeal[]; pending: Pending[]; log: LogEntry[]; counts: { reports: number; appeals: number; pending: number } }

export const ACTION_LABELS: Record<string, string> = {
  hidePost: "Removed a post", restorePost: "Restored a post", hideTopic: "Removed a topic", restoreTopic: "Restored a topic",
  dismissReports: "Dismissed reports", lockTopic: "Locked a topic", unlockTopic: "Unlocked a topic", pinTopic: "Pinned a topic",
  unpinTopic: "Unpinned a topic", moveTopic: "Moved a topic", hideMessage: "Removed a private message", restoreMessage: "Restored a private message",
  warn: "Warned", mute: "Muted", unmute: "Unmuted", suspend: "Suspended", unsuspend: "Lifted a suspension", ban: "Banned", unban: "Lifted a ban",
  approve: "Approved a member", clearHandle: "Asked for a new forum name", setRole: "Changed a role", setTrust: "Set a trust level",
  confirmLeader: "Confirmed a Leader", setBadges: "Changed badges", adjustPoints: "Adjusted points", decideAppeal: "Decided an appeal",
  createCategory: "Created a category", updateCategory: "Changed a category", grantAccess: "Let a member into a category",
  revokeAccess: "Removed category access", preapprove: "Pre-approved a member",
};

type Ask = { title: string; intro?: ReactNode; confirm: string; danger?: boolean; reason?: boolean; reasonRequired?: boolean; reasonLabel?: string; days?: { max: number; initial: number; label: string }; run: (reason: string, days: number) => Promise<void> };

export default function ModQueue({ call, admin, embedded = false, tab: initialTab = "reports" }: { call: Call; admin: boolean; embedded?: boolean; tab?: string }) {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [tab, setTab] = useState(initialTab);
  const [message, setMessage] = useState<Message>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setQueue(await call("/api/forum/mod")); }
    catch (e) { setMessage({ bad: true, text: e instanceof Error ? e.message : String(e) }); setQueue(q => q ?? { reports: [], appeals: [], pending: [], log: [], counts: { reports: 0, appeals: 0, pending: 0 } }); }
  }, [call]);
  useEffect(() => { void load(); }, [load]);

  const act = async (body: Record<string, unknown>, done: string) => {
    setBusy(true); setMessage(null);
    try { await call("/api/forum/mod", "POST", body); setMessage({ bad: false, text: done }); await load(); }
    catch (e) { setMessage({ bad: true, text: e instanceof Error ? e.message : String(e) }); throw e; }
    finally { setBusy(false); }
  };
  const askThen = (a: Ask) => setAsk(a);

  const body = !queue ? <Loading /> : (
    <>
      <div className="fm-tabs" role="tablist" aria-label="Staff queue">
        {([["reports", "Reports", queue.counts.reports], ["appeals", "Appeals", queue.counts.appeals], ["pending", "Approvals", queue.counts.pending], ["log", "Log", null]] as const).map(([key, label, n]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
            {label}{n !== null && n > 0 && <> <span className="fm-count">{n}</span></>}
          </button>
        ))}
      </div>
      <Msg m={message} />

      {tab === "reports" && (queue.reports.length === 0 ? <p className="fm-empty">No open reports. Nice.</p> : queue.reports.map(g => (
        <ReportCard key={`${g.targetType}:${g.targetId}`} g={g} admin={admin} busy={busy} embedded={embedded}
          act={act} ask={askThen} />
      )))}

      {tab === "appeals" && (queue.appeals.length === 0 ? <p className="fm-empty">No open appeals.</p> : queue.appeals.map(a => (
        <div key={a.id} className="fm-q-item">
          <div className="fm-q-head">
            <strong>@{a.handle ?? "deleted member"} appeals: {ACTION_LABELS[a.action.action] ?? a.action.action}</strong>
            <span className="fm-muted fm-small">{ago(a.createdAt)}</span>
          </div>
          <p className="fm-small fm-muted" style={{ margin: "6px 0" }}>Decision by {a.action.actorName}, {fullDate(a.action.createdAt)}{a.action.reason ? ` — “${a.action.reason}”` : ""}</p>
          <div className="fm-q-content"><Markup text={a.note} /></div>
          {a.canDecide ? (
            <div className="fm-actions">
              <button className="fm-btn small" disabled={busy} onClick={() => askThen({
                title: "Reverse the decision", confirm: "Reverse it", reasonRequired: false, reasonLabel: "Note to the member (optional)",
                run: async note => act({ action: "decideAppeal", appealId: a.id, decision: "overturn", note }, "Decision reversed and the member told."),
              })}>Reverse decision</button>
              <button className="fm-btn quiet small" disabled={busy} onClick={() => askThen({
                title: "Keep the decision", confirm: "Keep it", reasonRequired: false, reasonLabel: "Note to the member (optional)",
                run: async note => act({ action: "decideAppeal", appealId: a.id, decision: "uphold", note }, "Decision kept and the member told."),
              })}>Keep decision</button>
            </div>
          ) : <p className="fm-small fm-muted">You made this decision, so another moderator or an admin decides the appeal.</p>}
        </div>
      )))}

      {tab === "pending" && (queue.pending.length === 0 ? <p className="fm-empty">Nobody is waiting for approval.</p> : (
        <ul className="fm-list">
          {queue.pending.map(p => (
            <li key={p.memberId} style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <span><strong>@{p.handle}</strong> <span className="fm-muted fm-small">joined {ago(p.joinedAt)}{p.email ? ` · ${p.email}` : ""}</span></span>
              <button className="fm-btn small" disabled={busy} onClick={() => act({ action: "approve", memberId: p.memberId }, `@${p.handle} can post now.`).catch(() => undefined)}>Approve</button>
            </li>
          ))}
        </ul>
      ))}

      {tab === "log" && <LogTable entries={queue.log} />}
    </>
  );

  const content = (
    <div className={embedded ? "fm" : undefined}>
      {embedded && <style>{FORUM_CSS}</style>}
      {body}
      {ask && (
        <AskModal title={ask.title} intro={ask.intro} confirm={ask.confirm} danger={ask.danger} reason={ask.reason ?? true}
          reasonRequired={ask.reasonRequired ?? true} reasonLabel={ask.reasonLabel} days={ask.days}
          onClose={() => setAsk(null)}
          onConfirm={async (reason, days) => {
            try { await ask.run(reason, days); return null; }
            catch (e) { return e instanceof Error ? e.message : String(e); }
          }} />
      )}
    </div>
  );
  return content;
}

function ReportCard({ g, admin, busy, embedded, act, ask }: {
  g: Group; admin: boolean; busy: boolean; embedded: boolean;
  act: (body: Record<string, unknown>, done: string) => Promise<void>; ask: (a: Ask) => void;
}) {
  const c = g.content;
  const target = embedded ? "_blank" : undefined;
  const memberActions = (memberId: string | null | undefined, handle: string | null | undefined, label: string) => memberId ? (
    <>
      <button className="fm-btn quiet small" disabled={busy} onClick={() => ask({
        title: `Warn @${handle ?? "member"}`, confirm: "Send warning",
        run: async reason => act({ action: "warn", memberId, reason }, `Warning sent to @${handle}.`),
      })}>Warn {label}</button>
      <button className="fm-btn quiet small" disabled={busy} onClick={() => ask({
        title: `Mute @${handle ?? "member"}`, intro: "They can still read, but can't post, react or send messages.", confirm: "Mute",
        days: { max: MOD_LIMITS.muteDays, initial: 3, label: "Days" },
        run: async (reason, days) => act({ action: "mute", memberId, reason, days }, `@${handle} is muted for ${days} days.`),
      })}>Mute {label}…</button>
    </>
  ) : null;
  return (
    <div className="fm-q-item">
      <div className="fm-q-head">
        <strong>
          {g.targetType === "post" && (c ? <>{c.first ? "Topic" : "Reply"} in <a href={`/forum/t/${c.topicId}?post=${c.postId}#p${c.postId}`} target={target}>{c.topicTitle}</a> <span className="fm-muted fm-small">({c.category})</span></> : "A post that no longer exists")}
          {g.targetType === "message" && (c ? <>Private message from @{c.sender ?? "deleted member"} to @{c.recipient ?? "deleted member"}</> : "A message that no longer exists")}
          {g.targetType === "member" && (c ? <>Member <a href={`/forum/u/${encodeURIComponent(c.handle ?? "")}`} target={target}>@{c.handle ?? "(no name)"}</a></> : "A member who left")}
        </strong>
        <span className="fm-muted fm-small">{g.reports.length} report{g.reports.length === 1 ? "" : "s"} · weight {g.weight} · first {ago(g.firstAt)}</span>
      </div>

      {c && g.targetType === "post" && (
        <div className="fm-q-content">
          <div className="fm-small" style={{ marginBottom: 6 }}>
            <AuthorName author={c.author as Author} /> <span className="fm-muted">· {fullDate(c.createdAt)}</span>
            {c.status !== "visible" && <span className="fm-flag removed" style={{ marginLeft: 8 }}>{c.status === "flagged" ? "Hidden for review" : c.status === "hidden" ? "Removed" : "Deleted by author"}</span>}
          </div>
          <Markup text={c.body} />
        </div>
      )}
      {c && g.targetType === "message" && (
        <div className="fm-q-content">
          {(c.context as { id: number; handle: string | null; body: string | null; createdAt: number }[]).map(m => (
            <p key={m.id} className="fm-q-context"><strong>@{m.handle ?? "deleted member"}</strong> · {fullDate(m.createdAt)}<br />{m.body ?? <em>(removed)</em>}</p>
          ))}
          <p className="fm-q-context reported"><strong>@{c.sender ?? "deleted member"}</strong> · {fullDate(c.createdAt)} · reported{c.status !== "visible" ? " · removed" : ""}<br />{c.body}</p>
        </div>
      )}
      {c && g.targetType === "member" && (
        <div className="fm-q-content fm-small">
          <p style={{ margin: 0 }}>{c.rank} · {c.role !== "member" ? `${c.role} · ` : ""}{c.posts} posts · {c.points} points · joined {fullDate(c.joinedAt)} · standing: {c.standing}</p>
          {c.bio && <p className="fm-muted" style={{ margin: "6px 0 0" }}>{c.bio}</p>}
        </div>
      )}

      <ul className="fm-q-reports">
        {g.reports.map(r => (
          <li key={r.id}><strong>{r.reasonLabel}</strong> <span className="fm-muted">· {r.reporter === "Word filter" ? "word filter" : `@${r.reporter}`} · {ago(r.createdAt)}</span>{r.note && <> — {r.note}</>}</li>
        ))}
      </ul>

      <div className="fm-actions">
        {g.targetType === "post" && c && (
          <>
            {c.status !== "hidden" && c.status !== "deleted" && (
              <button className="fm-btn danger small" disabled={busy} onClick={() => ask({
                title: "Remove this post", intro: "The author is told why and can appeal. Points it earned stop counting and they lose 10.", confirm: "Remove post", danger: true,
                run: async reason => act({ action: "hidePost", postId: c.postId, reason }, "Post removed and the author told."),
              })}>Remove post</button>
            )}
            {c.first && c.topicStatus === "visible" && (
              <button className="fm-btn danger small" disabled={busy} onClick={() => ask({
                title: "Remove the whole topic", confirm: "Remove topic", danger: true,
                run: async reason => act({ action: "hideTopic", topicId: c.topicId, reason }, "Topic removed and the author told."),
              })}>Remove topic</button>
            )}
            <button className="fm-btn quiet small" disabled={busy} onClick={() => act({ action: "dismissReports", targetType: "post", targetId: g.targetId }, "Reports dismissed; the post stays.").catch(() => undefined)}>
              {c.status === "flagged" ? "Keep post and show it again" : "Keep post"}
            </button>
            {memberActions(c.authorId, c.author?.handle, "author")}
          </>
        )}
        {g.targetType === "message" && c && (
          <>
            {c.status === "visible" && (
              <button className="fm-btn danger small" disabled={busy} onClick={() => ask({
                title: "Remove this message", confirm: "Remove message", danger: true,
                run: async reason => act({ action: "hideMessage", messageId: c.messageId, reason }, "Message removed and the sender told."),
              })}>Remove message</button>
            )}
            <button className="fm-btn quiet small" disabled={busy} onClick={() => act({ action: "dismissReports", targetType: "message", targetId: g.targetId }, "Reports dismissed.").catch(() => undefined)}>Dismiss</button>
            {memberActions(c.senderId, c.sender, "sender")}
          </>
        )}
        {g.targetType === "member" && c && (
          <>
            {memberActions(c.memberId, c.handle, "")}
            <button className="fm-btn quiet small" disabled={busy} onClick={() => ask({
              title: `Suspend @${c.handle}`, intro: "They can't use the forum until the suspension ends.", confirm: "Suspend", danger: true,
              days: { max: admin ? MOD_LIMITS.suspendDays : MOD_LIMITS.moderatorSuspendDays, initial: 3, label: admin ? "Days" : `Days (moderators: up to ${MOD_LIMITS.moderatorSuspendDays})` },
              run: async (reason, days) => act({ action: "suspend", memberId: c.memberId, reason, days }, `@${c.handle} is suspended for ${days} days.`),
            })}>Suspend…</button>
            {admin && (
              <button className="fm-btn danger small" disabled={busy} onClick={() => ask({
                title: `Ban @${c.handle} from the forum`, confirm: "Ban", danger: true,
                run: async reason => act({ action: "ban", memberId: c.memberId, reason }, `@${c.handle} is banned from the forum.`),
              })}>Ban</button>
            )}
            <button className="fm-btn quiet small" disabled={busy} onClick={() => act({ action: "dismissReports", targetType: "member", targetId: g.targetId }, "Reports dismissed.").catch(() => undefined)}>Dismiss</button>
          </>
        )}
        {!c && (
          <button className="fm-btn quiet small" disabled={busy} onClick={() => act({ action: "dismissReports", targetType: g.targetType, targetId: g.targetId }, "Reports cleared.").catch(() => undefined)}>Clear reports</button>
        )}
      </div>
    </div>
  );
}

export function LogTable({ entries }: { entries: LogEntry[] }) {
  if (!entries.length) return <p className="fm-empty">Nothing logged yet.</p>;
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="fm-log">
        <thead><tr><th>When</th><th>Who</th><th>What</th><th>Member</th><th>Reason</th></tr></thead>
        <tbody>
          {entries.map(e => (
            <tr key={e.id}>
              <td style={{ whiteSpace: "nowrap" }} title={fullDate(e.createdAt)}>{ago(e.createdAt)}</td>
              <td style={{ whiteSpace: "nowrap" }}>{e.actor}</td>
              <td>{ACTION_LABELS[e.action] ?? e.action}{e.detail && typeof e.detail === "object" && (e.detail.to || e.detail.days || e.detail.amount || e.detail.level || e.detail.decision)
                ? <span className="fm-muted"> ({[e.detail.to && `to ${e.detail.to}`, e.detail.days && `${e.detail.days} days`, e.detail.amount && `${e.detail.amount > 0 ? "+" : ""}${e.detail.amount} points`, e.detail.level && e.detail.level, e.detail.decision].filter(Boolean).join(", ")})</span> : null}</td>
              <td>{e.member ? `@${e.member}` : <span className="fm-muted">—</span>}</td>
              <td>{e.reason ?? <span className="fm-muted">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
