"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { LIMITS } from "@/src/lib/forum-rules";
import { useForum } from "../_lib/ForumShell";
import { api, useApi, type Author } from "../_lib/api";
import { Avatar, Loading, Msg, Time, type Message } from "../_lib/ui";

interface Convo { id: number; other: Author; status: "request" | "active" | "declined"; startedByMe: boolean; lastMessageAt: number; lastFromMe: boolean; preview: string; unread: boolean }
interface Listing { box: string; conversations: Convo[]; counts: { unread: number; requests: number } }

const BOXES = [["inbox", "Inbox"], ["requests", "Requests"], ["archived", "Archived"]] as const;

function Messages() {
  const params = useSearchParams();
  const router = useRouter();
  const box = (params?.get("box") ?? "inbox") as "inbox" | "requests" | "archived";
  const presetTo = params?.get("to") ?? "";
  const { me, reload: reloadMe } = useForum();
  const { data, error } = useApi<Listing>(me?.member ? `/api/forum/messages?box=${box}` : null);
  const [composing, setComposing] = useState(!!presetTo);
  const [to, setTo] = useState(presetTo);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  useEffect(() => { document.title = "Messages · Forum · The Global Report"; }, []);
  useEffect(() => { if (presetTo) { setTo(presetTo); setComposing(true); } }, [presetTo]);

  if (!me) return <Loading />;
  if (!me.member) return <p className="fm-empty">{me.signedIn ? <>Pick a forum name to use private messages. <Link href="/forum/join?next=%2Fforum%2Fmessages">Join the forum</Link></> : <><a href="/account?next=%2Fforum%2Fmessages">Sign in</a> to see your messages.</>}</p>;
  if (!me.messages) return <><h1>Messages</h1><p className="fm-muted">Private messages are switched off at the moment.</p></>;

  return (
    <>
      <div className="fm-head">
        <div>
          <h1>Messages</h1>
          <p className="fm-lede">Private, one to one. A first message waits in the other member&apos;s Requests until they accept or reply. Moderators only see a message if one of you reports it.</p>
        </div>
        <div className="fm-actions">{!composing && <button className="fm-btn" onClick={() => setComposing(true)}>New message</button>}</div>
      </div>

      {composing && (
        <form className="fm-card" style={{ maxWidth: 720, marginBottom: 12 }} onSubmit={async e => {
          e.preventDefault();
          setBusy(true); setMessage(null);
          const res = await api<{ id: number; status: string }>("/api/forum/messages", "POST", { to: to.replace(/^@/, ""), body });
          setBusy(false);
          if (!res.ok) { setMessage({ bad: true, text: res.data.error ?? "The message could not be sent." }); return; }
          void reloadMe();
          router.push(`/forum/messages/${res.data.id}`);
        }}>
          <label className="fm-field" style={{ marginTop: 0 }}>To
            <input type="text" value={to} onChange={e => setTo(e.target.value)} placeholder="forum name, e.g. ana_k" autoComplete="off" required />
          </label>
          <label className="fm-field">Message
            <textarea value={body} onChange={e => setBody(e.target.value)} maxLength={LIMITS.messageMax} style={{ minHeight: 110 }} required />
          </label>
          <Msg m={message} />
          <div className="fm-actions" style={{ marginTop: 12 }}>
            <button className="fm-btn" disabled={busy || !to.trim() || !body.trim()}>{busy ? "Sending…" : "Send"}</button>
            <button type="button" className="fm-btn quiet" onClick={() => { setComposing(false); setMessage(null); }}>Cancel</button>
          </div>
        </form>
      )}

      <div className="fm-tabs" role="tablist" aria-label="Message folders">
        {BOXES.map(([key, label]) => (
          <Link key={key} href={`/forum/messages?box=${key}`} role="tab" aria-selected={box === key}>
            {label}
            {key === "inbox" && (data?.counts.unread ?? 0) > 0 && <> <span className="fm-count">{data!.counts.unread}</span></>}
            {key === "requests" && (data?.counts.requests ?? 0) > 0 && <> <span className="fm-count">{data!.counts.requests}</span></>}
          </Link>
        ))}
      </div>
      {error && <Msg m={{ bad: true, text: error }} />}
      {!data && !error && <Loading />}
      {data && (data.conversations.length === 0 ? (
        <p className="fm-empty">{box === "requests" ? "No message requests." : box === "archived" ? "Nothing archived." : "No conversations yet."}</p>
      ) : (
        <ul className="fm-list">
          {data.conversations.map(c => (
            <li key={c.id} className={c.unread ? "fm-unread" : undefined}>
              <Link href={`/forum/messages/${c.id}`} className="fm-convo">
                <Avatar handle={c.other.handle} size={40} />
                <span style={{ minWidth: 0 }}>
                  <span className="fm-convo-name">{c.other.handle ? `@${c.other.handle}` : "Deleted member"}</span>
                  {c.status === "request" && c.startedByMe && <span className="fm-flag" style={{ marginLeft: 8 }}>Waiting for them to accept</span>}
                  {c.status === "request" && !c.startedByMe && <span className="fm-flag pin" style={{ marginLeft: 8 }}>Request</span>}
                  {c.status === "declined" && <span className="fm-flag" style={{ marginLeft: 8 }}>{c.startedByMe ? "Not accepted" : "Declined"}</span>}
                  <span className="fm-convo-preview" style={{ display: "block" }}>{c.lastFromMe ? "You: " : ""}{c.preview || "…"}</span>
                </span>
                <span className="fm-muted fm-small"><Time s={c.lastMessageAt} /></span>
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </>
  );
}

export default function MessagesPage() {
  return <Suspense fallback={<Loading />}><Messages /></Suspense>;
}
