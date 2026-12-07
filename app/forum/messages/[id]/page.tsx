"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { LIMITS } from "@/src/lib/forum-rules";
import Markup from "../../_lib/Markup";
import { useForum } from "../../_lib/ForumShell";
import { api, fullDate, type Author } from "../../_lib/api";
import { AuthorName, Loading, Msg, ReportButton, Time, type Message } from "../../_lib/ui";

interface Bubble { id: number; mine: boolean; body: string | null; hidden: boolean; createdAt: number }
interface Conversation {
  conversation: { id: number; status: "request" | "active" | "declined"; startedByMe: boolean; createdAt: number; archived: boolean };
  other: Author; messages: Bubble[]; blocked: boolean;
  can: { send: boolean; sendBlocker: string | null; accept: boolean; decline: boolean; report: boolean };
}

/** Open conversations ask for new messages every 20 seconds (live sockets can come later). */
const POLL_MS = 20000;

export default function ConversationPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { reload: reloadMe } = useForum();
  const [data, setData] = useState<Conversation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const lastId = useRef(0);

  const load = useCallback(async (fresh: boolean) => {
    const res = await api<Conversation>(`/api/forum/messages/${id}${fresh ? "" : `?after=${lastId.current}`}`);
    if (!res.ok) { if (fresh) setError(res.data.error ?? "This conversation could not be loaded."); return; }
    const incoming = res.data.messages;
    if (incoming.length) lastId.current = incoming[incoming.length - 1].id;
    setData(d => fresh || !d ? res.data : { ...res.data, messages: [...d.messages, ...incoming.filter(m => !d.messages.some(x => x.id === m.id))] });
    if (incoming.length) requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: "end" }));
  }, [id]);

  useEffect(() => { lastId.current = 0; void load(true).then(() => reloadMe()); }, [load, reloadMe]);
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(false); }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => { if (data?.other.handle) document.title = `@${data.other.handle} · Messages · The Global Report`; }, [data?.other.handle]);

  const update = async (action: string, done: string) => {
    const res = await api(`/api/forum/messages/${id}`, "PATCH", { action });
    if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "That didn't work." }); return; }
    setMessage({ bad: false, text: done });
    await load(true);
    void reloadMe();
  };

  if (error) return <><p className="fm-crumbs"><Link href="/forum/messages">Messages</Link></p><Msg m={{ bad: true, text: error }} /></>;
  if (!data) return <Loading />;
  const c = data.conversation;

  return (
    <>
      <p className="fm-crumbs"><Link href="/forum/messages">Messages</Link></p>
      <div className="fm-head">
        <div>
          <h1 style={{ fontSize: 26 }}>{data.other.handle ? <AuthorName author={data.other} avatar={34} /> : "Deleted member"}</h1>
          <p className="fm-muted fm-small" style={{ margin: 0 }}>Conversation started {fullDate(c.createdAt)}</p>
        </div>
        <div className="fm-actions">
          <button className="fm-btn quiet small" onClick={() => update(c.archived ? "unarchive" : "archive", c.archived ? "Moved back to your inbox." : "Archived. A new message brings it back.")}>{c.archived ? "Unarchive" : "Archive"}</button>
          {data.other.handle && (
            <button className="fm-btn quiet small" onClick={async () => {
              const res = await api(`/api/forum/members/${encodeURIComponent(data.other.handle!)}`, "POST", { action: data.blocked ? "unblock" : "block" });
              if (!res.ok) setMessage({ bad: true, text: res.data.error ?? "That didn't work." });
              else { setMessage({ bad: false, text: data.blocked ? "Unblocked." : `Blocked. @${data.other.handle} can't message you.` }); await load(true); }
            }}>{data.blocked ? "Unblock" : "Block"}</button>
          )}
        </div>
      </div>

      {data.can.accept && (
        <div className="fm-banner" style={{ margin: "14px 0" }}>
          <strong>@{data.other.handle} would like to message you.</strong> Accept to reply, or decline and they can&apos;t send more.
          <div className="fm-actions" style={{ marginTop: 8 }}>
            <button className="fm-btn small" onClick={() => update("accept", "Accepted.")}>Accept</button>
            <button className="fm-btn quiet small" onClick={() => update("decline", "Declined.")}>Decline</button>
            <button className="fm-btn quiet small" onClick={async () => {
              await api(`/api/forum/members/${encodeURIComponent(data.other.handle ?? "")}`, "POST", { action: "block" });
              router.push("/forum/messages?box=requests");
            }}>Block</button>
          </div>
        </div>
      )}
      <Msg m={message} />

      <div className="fm-thread" aria-live="polite">
        {data.messages.length === 0 && <p className="fm-empty">No messages.</p>}
        {data.messages.map(m => (
          <div key={m.id} className={`fm-bubble${m.mine ? " mine" : ""}`}>
            {m.hidden ? <em className="fm-muted">Removed by a moderator.</em> : <Markup text={m.body ?? ""} />}
            <div className="fm-bubble-meta">
              <Time s={m.createdAt} />
              {!m.mine && !m.hidden && <ReportButton type="message" id={m.id} />}
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>

      {data.can.send ? (
        <form style={{ borderTop: "1px solid #e5e7eb", paddingTop: 12 }} onSubmit={async e => {
          e.preventDefault();
          setBusy(true); setMessage(null);
          const res = await api(`/api/forum/messages/${id}`, "POST", { body });
          setBusy(false);
          if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "The message could not be sent." }); return; }
          setBody("");
          await load(false);
        }}>
          <label className="fm-field" style={{ marginTop: 0 }}><span className="fm-small fm-muted">{c.status === "request" && !c.startedByMe ? "Replying accepts the request." : "Message"}</span>
            <textarea value={body} onChange={e => setBody(e.target.value)} maxLength={LIMITS.messageMax} style={{ minHeight: 90 }}
              onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit(); }} />
          </label>
          <div className="fm-actions" style={{ marginTop: 10 }}>
            <button className="fm-btn" disabled={busy || !body.trim()}>{busy ? "Sending…" : "Send"}</button>
            <span className="fm-muted fm-small">Ctrl + Enter sends</span>
          </div>
        </form>
      ) : <p className="fm-muted" style={{ borderTop: "1px solid #e5e7eb", paddingTop: 12 }}>{data.can.sendBlocker}</p>}
    </>
  );
}
