"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { MOD_LIMITS, TRUST_NAMES } from "@/src/lib/forum-rules";
import { useForum } from "../../_lib/ForumShell";
import { api, day, useApi } from "../../_lib/api";
import { AskModal, Avatar, Loading, Msg, ReportButton, Time, type Message } from "../../_lib/ui";

interface Profile {
  member: {
    handle: string; bio: string | null; role: "member" | "moderator" | "admin"; trust: number; rank: string; points: number; posts: number;
    topics: number; answers: number; reactionsReceived: number; joinedAt: number | null; verified: string | null; founding: boolean; banned: boolean;
    badges: { key: string; label: string; description: string }[]; unlocks: string;
  };
  recent: { postId: number; topicId: number; title: string; started: boolean; createdAt: number; excerpt: string }[];
  self: boolean; blocked: boolean;
  can: { message: boolean; messageBlocker: string | null; block: boolean; report: boolean };
  staffView: null | { memberId: string; status: string; mutedUntil: number | null; suspendedUntil: number | null; trustOverride: number | null; leaderConfirmed: boolean; lastWarningAt: number | null };
}

type Ask = { title: string; intro?: string; confirm: string; danger?: boolean; reason?: boolean; days?: { max: number; initial: number; label: string }; body: (reason: string, days: number) => Record<string, unknown>; done: string };

export default function ProfilePage() {
  const { handle } = useParams<{ handle: string }>();
  const name = decodeURIComponent(handle);
  const { me } = useForum();
  const { data, error, reload } = useApi<Profile>(`/api/forum/members/${encodeURIComponent(name)}`);
  const [message, setMessage] = useState<Message>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => { if (data) document.title = `@${data.member.handle} · Forum · The Global Report`; }, [data]);

  if (error) return <><p className="fm-crumbs"><Link href="/forum">Forum</Link></p><Msg m={{ bad: true, text: error }} /></>;
  if (!data) return <Loading />;
  const m = data.member;
  const sv = data.staffView;
  const viewerAdmin = me?.member?.role === "admin";
  const now = Date.now() / 1000;

  const modAct = async (body: Record<string, unknown>, done: string): Promise<string | null> => {
    const res = await api("/api/forum/mod", "POST", body);
    if (!res.ok) return res.data.error ?? "That didn't work.";
    setMessage({ bad: false, text: done });
    await reload();
    return null;
  };

  return (
    <>
      <p className="fm-crumbs"><Link href="/forum">Forum</Link> › Members</p>
      <div className="fm-profile">
        <Avatar handle={m.handle} size={88} />
        <div style={{ minWidth: 0 }}>
          <h1>@{m.handle}</h1>
          <div className="fm-actions" style={{ gap: 6 }}>
            {m.role !== "member" && <span className="fm-role">{m.role === "admin" ? "Admin" : "Moderator"}</span>}
            {m.role === "member" && <span className={`fm-rank r${m.trust}`}>{m.rank}</span>}
            {m.verified && <span className="fm-verified">✓ {m.verified}</span>}
            {m.banned && <span className="fm-flag removed">Banned</span>}
            <span className="fm-muted fm-small">Joined {day(m.joinedAt)}</span>
          </div>
          {m.bio && <p style={{ margin: "10px 0 0", maxWidth: 640 }}>{m.bio}</p>}
          <div className="fm-stats">
            <div><strong>{m.points.toLocaleString()}</strong>points</div>
            <div><strong>{m.posts.toLocaleString()}</strong>posts</div>
            <div><strong>{m.topics.toLocaleString()}</strong>topics</div>
            <div><strong>{m.answers.toLocaleString()}</strong>accepted answers</div>
            <div><strong>{m.reactionsReceived.toLocaleString()}</strong>reactions received</div>
          </div>
          <div className="fm-actions" style={{ marginTop: 16 }}>
            {data.self ? <Link className="fm-btn quiet small" href="/forum/settings">Edit your profile</Link> : (
              <>
                {data.can.message
                  ? <Link className="fm-btn small" href={`/forum/messages?to=${encodeURIComponent(m.handle)}`}>Send a message</Link>
                  : me?.member && data.can.messageBlocker && <span className="fm-muted fm-small">{data.can.messageBlocker}</span>}
                {data.can.block && (
                  <button className="fm-btn quiet small" onClick={async () => {
                    const res = await api(`/api/forum/members/${encodeURIComponent(m.handle)}`, "POST", { action: data.blocked ? "unblock" : "block" });
                    if (!res.ok) setMessage({ bad: true, text: res.data.error ?? "That didn't work." });
                    else { setMessage({ bad: false, text: data.blocked ? `You unblocked @${m.handle}.` : `You blocked @${m.handle}. They can't message you, and you won't be told about their replies.` }); await reload(); }
                  }}>{data.blocked ? "Unblock" : "Block"}</button>
                )}
                {data.can.report && <ReportButton type="member" id={m.handle} label="Report member" />}
              </>
            )}
          </div>
        </div>
      </div>
      <Msg m={message} />

      {m.badges.length > 0 && (
        <>
          <h2>Badges</h2>
          <ul className="fm-badges">
            {m.badges.map(b => <li key={b.key}><strong>{b.label}</strong><small>{b.description}</small></li>)}
          </ul>
        </>
      )}

      {data.self && <p className="fm-small fm-muted">At {m.rank} you can: {m.unlocks.toLowerCase()}.</p>}

      <h2>Recent posts</h2>
      {data.recent.length === 0 ? <p className="fm-muted">No posts yet.</p> : (
        <ul className="fm-list">
          {data.recent.map(r => (
            <li key={r.postId}>
              <Link href={`/forum/t/${r.topicId}?post=${r.postId}#p${r.postId}`} className="fm-topic-title" style={{ fontSize: 15 }}>{r.started ? r.title : `Re: ${r.title}`}</Link>
              <div className="fm-topic-meta"><Time s={r.createdAt} /> · {r.excerpt}</div>
            </li>
          ))}
        </ul>
      )}

      {sv && !data.self && (
        <div className="fm-staff">
          <h3>Staff</h3>
          <p className="fm-small" style={{ margin: "0 0 10px" }}>
            Status: <strong>{sv.status}</strong>
            {sv.mutedUntil && sv.mutedUntil > now && <> · muted until {day(sv.mutedUntil)}</>}
            {sv.suspendedUntil && sv.suspendedUntil > now && <> · suspended until {day(sv.suspendedUntil)}</>}
            {sv.lastWarningAt && <> · last warned {day(sv.lastWarningAt)}</>}
            {sv.trustOverride !== null && <> · trust set by an admin: {TRUST_NAMES[sv.trustOverride]}</>}
          </p>
          <div className="fm-actions">
            {sv.status === "pending" && <button className="fm-btn small" onClick={async () => { const f = await modAct({ action: "approve", memberId: sv.memberId }, `@${m.handle} can post now.`); if (f) setMessage({ bad: true, text: f }); }}>Approve</button>}
            <button className="fm-btn quiet small" onClick={() => setAsk({ title: `Warn @${m.handle}`, confirm: "Send warning", body: reason => ({ action: "warn", memberId: sv.memberId, reason }), done: "Warning sent." })}>Warn</button>
            {sv.mutedUntil && sv.mutedUntil > now
              ? <button className="fm-btn quiet small" onClick={async () => { const f = await modAct({ action: "unmute", memberId: sv.memberId }, "Mute lifted."); if (f) setMessage({ bad: true, text: f }); }}>Lift mute</button>
              : <button className="fm-btn quiet small" onClick={() => setAsk({ title: `Mute @${m.handle}`, intro: "They can read but can't post, react or send messages.", confirm: "Mute", days: { max: MOD_LIMITS.muteDays, initial: 3, label: "Days" }, body: (reason, days) => ({ action: "mute", memberId: sv.memberId, reason, days }), done: "Muted." })}>Mute…</button>}
            {sv.suspendedUntil && sv.suspendedUntil > now
              ? <button className="fm-btn quiet small" onClick={async () => { const f = await modAct({ action: "unsuspend", memberId: sv.memberId }, "Suspension lifted."); if (f) setMessage({ bad: true, text: f }); }}>Lift suspension</button>
              : <button className="fm-btn quiet small" onClick={() => setAsk({ title: `Suspend @${m.handle}`, intro: "They can't use the forum until it ends.", confirm: "Suspend", danger: true, days: { max: viewerAdmin ? MOD_LIMITS.suspendDays : MOD_LIMITS.moderatorSuspendDays, initial: 3, label: viewerAdmin ? "Days" : `Days (up to ${MOD_LIMITS.moderatorSuspendDays})` }, body: (reason, days) => ({ action: "suspend", memberId: sv.memberId, reason, days }), done: "Suspended." })}>Suspend…</button>}
            <button className="fm-btn quiet small" onClick={() => setAsk({ title: `Ask @${m.handle} for a new forum name`, intro: "Their current name is released and they pick a new one next time they visit.", confirm: "Clear name", body: reason => ({ action: "clearHandle", memberId: sv.memberId, reason }), done: "Name cleared." })}>Clear name…</button>
            {viewerAdmin && (sv.status === "banned"
              ? <button className="fm-btn quiet small" onClick={async () => { const f = await modAct({ action: "unban", memberId: sv.memberId }, "Ban lifted."); if (f) setMessage({ bad: true, text: f }); }}>Lift ban</button>
              : <button className="fm-btn danger small" onClick={() => setAsk({ title: `Ban @${m.handle} from the forum`, confirm: "Ban", danger: true, body: reason => ({ action: "ban", memberId: sv.memberId, reason }), done: "Banned." })}>Ban</button>)}
            {viewerAdmin && m.role === "member" && (
              <button className="fm-btn quiet small" onClick={async () => { const f = await modAct({ action: "setRole", memberId: sv.memberId, role: "moderator" }, `@${m.handle} is now a moderator.`); if (f) setMessage({ bad: true, text: f }); }}>Make moderator</button>
            )}
            {viewerAdmin && m.role === "moderator" && (
              <button className="fm-btn quiet small" onClick={async () => { const f = await modAct({ action: "setRole", memberId: sv.memberId, role: "member" }, `@${m.handle} is no longer a moderator.`); if (f) setMessage({ bad: true, text: f }); }}>Remove moderator</button>
            )}
          </div>
          <p className="fm-small fm-muted" style={{ margin: "10px 0 0" }}><Link href={`/forum/moderation?member=${sv.memberId}`}>Staff log for this member</Link></p>
        </div>
      )}

      {ask && (
        <AskModal title={ask.title} intro={ask.intro} confirm={ask.confirm} danger={ask.danger} reason={ask.reason ?? true} days={ask.days}
          onClose={() => setAsk(null)} onConfirm={(reason, days) => modAct(ask.body(reason, days), ask.done)} />
      )}
    </>
  );
}

