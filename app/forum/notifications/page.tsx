"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useForum } from "../_lib/ForumShell";
import { api, useApi } from "../_lib/api";
import { Loading, Modal, Msg, Time, type Message } from "../_lib/ui";

interface Notification {
  id: number; kind: string; actor: string | null; topicId: number | null; topicTitle: string | null; postId: number | null;
  text: string | null; count: number; createdAt: number; read: boolean; actionId: number | null;
  appeal: null | "available" | "closed" | "open" | "upheld" | "overturned";
}

const ICON: Record<string, string> = { reply: "💬", mention: "@", answer: "✓", moderation: "⚑", appeal: "⚖", approved: "👋", role: "★" };

function line(n: Notification) {
  const topic = n.topicId ? <Link href={`/forum/t/${n.topicId}${n.postId ? `?post=${n.postId}#p${n.postId}` : ""}`}>{n.topicTitle ?? "a topic"}</Link> : null;
  const who = n.actor ? <Link href={`/forum/u/${encodeURIComponent(n.actor)}`}><strong>@{n.actor}</strong></Link> : <strong>Someone</strong>;
  switch (n.kind) {
    case "reply": return <>{n.count > 1 ? <>{n.count} new replies</> : <>{who} replied</>} in {topic}</>;
    case "mention": return <>{who} mentioned you in {topic}</>;
    case "answer": return <>{who} accepted your reply as the answer in {topic}</>;
    default: return <>{n.text}{topic && <> · {topic}</>}</>;
  }
}

export default function NotificationsPage() {
  const { me, reload: reloadMe } = useForum();
  const { data, error, reload } = useApi<{ notifications: Notification[] }>(me?.member ? "/api/forum/notifications" : null);
  const [appealing, setAppealing] = useState<Notification | null>(null);
  const [message, setMessage] = useState<Message>(null);
  useEffect(() => { document.title = "Notifications · Forum · The Global Report"; }, []);
  // Opening the page counts as reading them (after the list has been shown once).
  useEffect(() => {
    if (!data?.notifications.some(n => !n.read)) return;
    const timer = setTimeout(async () => { await api("/api/forum/notifications", "POST", {}); void reloadMe(); }, 1500);
    return () => clearTimeout(timer);
  }, [data, reloadMe]);

  if (!me) return <Loading />;
  if (!me.member) return <p className="fm-empty">{me.signedIn ? <><Link href="/forum/join">Join the forum</Link> to get notifications.</> : <><a href="/account?next=%2Fforum%2Fnotifications">Sign in</a> to see notifications.</>}</p>;

  return (
    <>
      <h1>Notifications</h1>
      <p className="fm-lede">Replies to topics you follow, mentions, accepted answers and messages from the moderators. You follow topics you start or reply to.</p>
      <Msg m={message} />
      {error && <Msg m={{ bad: true, text: error }} />}
      {!data && !error && <Loading />}
      {data && (data.notifications.length === 0 ? <p className="fm-empty">Nothing yet.</p> : (
        <ul className="fm-list">
          {data.notifications.map(n => (
            <li key={n.id} className={n.read ? undefined : "fm-unread"}>
              <div className="fm-notif">
                <span className="fm-notif-icon" aria-hidden="true">{ICON[n.kind] ?? "•"}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="fm-notif-text">{line(n)}</div>
                  {(n.kind === "reply" || n.kind === "mention") && n.text && <div className="fm-muted fm-small" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n.text}</div>}
                  <div className="fm-muted fm-small">
                    <Time s={n.createdAt} />
                    {n.appeal === "available" && <> · <button className="fm-link" style={{ color: "#cc0000" }} onClick={() => setAppealing(n)}>Appeal this decision</button></>}
                    {n.appeal === "open" && <> · appeal sent, waiting for a decision</>}
                    {n.appeal === "upheld" && <> · appeal decided: the decision stands</>}
                    {n.appeal === "overturned" && <> · appeal accepted</>}
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ))}
      {appealing && <AppealModal n={appealing} onClose={() => setAppealing(null)} onDone={async () => { setAppealing(null); setMessage({ bad: false, text: "Appeal sent. A different moderator will decide it, and you'll be told here." }); await reload(); }} />}
    </>
  );
}

function AppealModal({ n, onClose, onDone }: { n: Notification; onClose: () => void; onDone: () => Promise<void> }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Appeal this decision" onClose={onClose}>
      <p className="fm-small fm-muted" style={{ marginTop: 0 }}>{n.text}</p>
      <form onSubmit={async e => {
        e.preventDefault();
        setBusy(true); setError(null);
        const res = await api("/api/forum/reports", "POST", { type: "appeal", actionId: n.actionId, note });
        setBusy(false);
        if (!res.ok) { setError(res.data.error ?? "The appeal could not be sent."); return; }
        await onDone();
      }}>
        <label className="fm-field" style={{ marginTop: 0 }}>Why should the decision change?
          <textarea value={note} onChange={e => setNote(e.target.value)} maxLength={1000} style={{ minHeight: 110 }} required />
          <small>A moderator who wasn't involved decides. You can appeal each decision once.</small>
        </label>
        {error && <p className="fm-msg bad" role="alert">{error}</p>}
        <div className="fm-actions" style={{ marginTop: 14 }}>
          <button className="fm-btn" disabled={busy || note.trim().length < 10}>{busy ? "Sending…" : "Send appeal"}</button>
          <button type="button" className="fm-btn quiet" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}
